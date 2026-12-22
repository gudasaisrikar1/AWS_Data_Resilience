"""Amazon DynamoDB implementation of DatabaseAdapter powered by Boto3."""

from __future__ import annotations

from copy import deepcopy
from decimal import Decimal
from typing import Any

from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import BotoCoreError, ClientError

from app.adapters.database.base import DatabaseAdapter
from app.core.exceptions import (
    DatabaseConnectionError,
    DuplicateRecordError,
    RestoreSafetyError,
)
from app.utils.canonical_json import extract_record_id

SAFE_TEST_PREFIXES = ("restore_test_", "test_")


def _to_ddb(value: Any) -> Any:
    """Recursively convert Python floats into Decimal for DynamoDB compatibility."""
    if isinstance(value, bool):
        return value
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, list):
        return [_to_ddb(v) for v in value]
    if isinstance(value, dict):
        return {str(k): _to_ddb(v) for k, v in value.items()}
    return value


def _from_ddb(value: Any) -> Any:
    """Recursively convert DynamoDB Decimal values back to Python int/float."""
    if isinstance(value, Decimal):
        if value == value.to_integral_value():
            return int(value)
        return float(value)
    if isinstance(value, list):
        return [_from_ddb(v) for v in value]
    if isinstance(value, dict):
        return {str(k): _from_ddb(v) for k, v in value.items()}
    return value


class DynamoDBAdapter(DatabaseAdapter):
    """Amazon DynamoDB adapter supporting indexed queries, pagination, and conditional writes."""

    def __init__(
        self,
        ddb_resource: Any,
        ddb_client: Any,
        table_prefix: str = "resilience_",
    ) -> None:
        self._resource = ddb_resource
        self._client = ddb_client
        self._prefix = table_prefix

    def _resolve_table_and_pk(self, collection_name: str) -> tuple[str, str]:
        """Map logical collection names to DynamoDB table names and partition keys."""
        mapping = {
            "resilience_datasets": (f"{self._prefix}datasets", "dataset_name"),
            "resilience_backups": (f"{self._prefix}backups", "backup_id"),
            "resilience_recovery_reports": (f"{self._prefix}recovery_reports", "report_id"),
            "resilience_audit_logs": (f"{self._prefix}audit_logs", "log_partition"),
            "resilience_scheduler_state": (f"{self._prefix}state", "state_key"),
            "resilience_restore_sessions": (f"{self._prefix}state", "state_key"),
        }
        if collection_name in mapping:
            return mapping[collection_name]
        if collection_name.startswith(SAFE_TEST_PREFIXES):
            return f"{self._prefix}{collection_name}", "_id"
        return collection_name, "_id"

    def _table(self, table_name: str) -> Any:
        return self._resource.Table(table_name)

    @staticmethod
    def _error_code(exc: ClientError) -> str:
        return str(exc.response.get("Error", {}).get("Code", ""))

    def _translate_error(self, action: str, target: str, exc: Exception) -> DatabaseConnectionError:
        if isinstance(exc, ClientError):
            code = self._error_code(exc)
            msg = exc.response.get("Error", {}).get("Message", str(exc))
            return DatabaseConnectionError(f"DynamoDB {code} during {action} on '{target}': {msg}")
        return DatabaseConnectionError(f"DynamoDB SDK error during {action} on '{target}': {exc}")

    def _prepare_item(self, collection_name: str, doc: dict[str, Any]) -> tuple[str, str, dict[str, Any]]:
        """Normalize a document for its target DynamoDB table & key schema."""
        table_name, pk_name = self._resolve_table_and_pk(collection_name)
        item = deepcopy(doc)

        if collection_name == "resilience_audit_logs":
            item["log_partition"] = "AUDIT"
            item["timestamp_event_id"] = f"{item['timestamp']}#{item['event_id']}"
            # DynamoDB GSI keys (dataset) cannot be NULL or empty string
            if not item.get("dataset"):
                item.pop("dataset", None)
        elif collection_name == "resilience_scheduler_state":
            sid = item.get("scheduler_id", "local_scheduler")
            item["state_key"] = f"SCHEDULER#{sid}"
        elif collection_name == "resilience_restore_sessions":
            bid = item["backup_id"]
            item["state_key"] = f"RESTORE_SESSION#{bid}"
        elif pk_name == "_id" and "_id" not in item:
            item["_id"] = extract_record_id(item)

        return table_name, pk_name, _to_ddb(item)

    @staticmethod
    def _clean_item(collection_name: str, raw: dict[str, Any]) -> dict[str, Any]:
        """Strip internal DynamoDB composite keys before returning to services."""
        doc = _from_ddb(raw)
        if collection_name == "resilience_audit_logs":
            doc.pop("log_partition", None)
            doc.pop("timestamp_event_id", None)
        elif collection_name in ("resilience_scheduler_state", "resilience_restore_sessions"):
            doc.pop("state_key", None)
        return doc

    @staticmethod
    def _build_filter_expression(query: dict[str, Any]) -> Any:
        expr: Any = None
        for key, val in query.items():
            cond = Attr(key).eq(_to_ddb(val))
            expr = cond if expr is None else (expr & cond)
        return expr

    def _paginated_scan(
        self,
        table: Any,
        filter_query: dict[str, Any] | None = None,
        limit: int | None = None,
        consistent_read: bool = False,
    ) -> list[dict[str, Any]]:
        kwargs: dict[str, Any] = {}
        if consistent_read:
            kwargs["ConsistentRead"] = True
        if filter_query:
            kwargs["FilterExpression"] = self._build_filter_expression(filter_query)

        items: list[dict[str, Any]] = []
        while True:
            resp = table.scan(**kwargs)
            items.extend(resp.get("Items", []))
            if limit and len(items) >= limit:
                return items[:limit]
            last_key = resp.get("LastEvaluatedKey")
            if not last_key:
                break
            kwargs["ExclusiveStartKey"] = last_key
        return items

    def _paginated_query(
        self,
        table: Any,
        key_condition: Any,
        index_name: str | None = None,
        descending: bool = True,
        limit: int | None = None,
        filter_query: dict[str, Any] | None = None,
        consistent_read: bool = False,
    ) -> list[dict[str, Any]]:
        kwargs: dict[str, Any] = {
            "KeyConditionExpression": key_condition,
            "ScanIndexForward": not descending,
        }
        if index_name:
            kwargs["IndexName"] = index_name
        elif consistent_read:
            kwargs["ConsistentRead"] = True
        if filter_query:
            kwargs["FilterExpression"] = self._build_filter_expression(filter_query)
        if limit and not filter_query:
            kwargs["Limit"] = limit

        items: list[dict[str, Any]] = []
        while True:
            resp = table.query(**kwargs)
            items.extend(resp.get("Items", []))
            if limit and len(items) >= limit:
                return items[:limit]
            last_key = resp.get("LastEvaluatedKey")
            if not last_key:
                break
            kwargs["ExclusiveStartKey"] = last_key
        return items

    def ping(self) -> bool:
        """Verify DynamoDB reachability using DescribeTable on resilience_datasets."""
        table_name = f"{self._prefix}datasets"
        try:
            self._client.describe_table(TableName=table_name)
            return True
        except ClientError as exc:
            if self._error_code(exc) == "ResourceNotFoundException":
                # DynamoDB API is reachable even if table is not created yet
                self._client.list_tables(Limit=1)
                return True
            raise self._translate_error("ping", table_name, exc) from exc
        except BotoCoreError as exc:
            raise self._translate_error("ping", table_name, exc) from exc

    def list_collections(self) -> list[str]:
        """List all DynamoDB tables visible in the configured region."""
        tables: list[str] = []
        kwargs: dict[str, Any] = {}
        try:
            while True:
                resp = self._client.list_tables(**kwargs)
                tables.extend(resp.get("TableNames", []))
                last = resp.get("LastEvaluatedTableName")
                if not last:
                    break
                kwargs["ExclusiveStartTableName"] = last
            return sorted(tables)
        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("list_collections", "all_tables", exc) from exc

    def get_all_records(self, collection_name: str) -> list[dict[str, Any]]:
        """Read all items from a DynamoDB table using paginated scan with ConsistentRead."""
        table_name, _ = self._resolve_table_and_pk(collection_name)
        table = self._table(table_name)
        try:
            raw_items = self._paginated_scan(table, consistent_read=True)
            return [self._clean_item(collection_name, item) for item in raw_items]
        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("get_all_records", table_name, exc) from exc

    def count_records(self, collection_name: str) -> int:
        """Count records accurately via Select='COUNT' paginated scan."""
        table_name, _ = self._resolve_table_and_pk(collection_name)
        table = self._table(table_name)
        total = 0
        kwargs: dict[str, Any] = {"Select": "COUNT", "ConsistentRead": True}
        try:
            while True:
                resp = table.scan(**kwargs)
                total += int(resp.get("Count", 0))
                last_key = resp.get("LastEvaluatedKey")
                if not last_key:
                    break
                kwargs["ExclusiveStartKey"] = last_key
            return total
        except ClientError as exc:
            if self._error_code(exc) == "ResourceNotFoundException":
                return 0
            raise self._translate_error("count_records", table_name, exc) from exc
        except BotoCoreError as exc:
            raise self._translate_error("count_records", table_name, exc) from exc

    def insert_many(self, collection_name: str, records: list[dict[str, Any]]) -> int:
        """Batch-insert records while checking for duplicate primary keys."""
        if not records:
            return 0
        table_name, pk_name = self._resolve_table_and_pk(collection_name)
        table = self._table(table_name)

        prepared: list[dict[str, Any]] = []
        seen_pks: set[str] = set()
        for rec in records:
            _, _, item = self._prepare_item(collection_name, rec)
            pk_val = str(item.get(pk_name, ""))
            if pk_val in seen_pks:
                raise DuplicateRecordError(
                    f"Duplicate primary key '{pk_val}' in batch for '{table_name}'."
                )
            seen_pks.add(pk_val)
            prepared.append(item)

        try:
            with table.batch_writer() as batch:
                for item in prepared:
                    batch.put_item(Item=item)
            return len(prepared)
        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("insert_many", table_name, exc) from exc

    def insert_one(self, collection_name: str, document: dict[str, Any]) -> str:
        """Insert a single item with conditional duplicate-key protection."""
        table_name, pk_name, item = self._prepare_item(collection_name, document)
        table = self._table(table_name)

        put_kwargs: dict[str, Any] = {"Item": item}
        if collection_name == "resilience_audit_logs":
            put_kwargs["ConditionExpression"] = (
                "attribute_not_exists(log_partition) AND attribute_not_exists(timestamp_event_id)"
            )
            pk_out = str(item["event_id"])
        else:
            put_kwargs["ConditionExpression"] = f"attribute_not_exists({pk_name})"
            pk_out = str(item[pk_name])

        try:
            table.put_item(**put_kwargs)
            return pk_out
        except ClientError as exc:
            if self._error_code(exc) == "ConditionalCheckFailedException":
                raise DuplicateRecordError(
                    f"Duplicate item '{pk_out}' already exists in '{table_name}'."
                ) from exc
            raise self._translate_error("insert_one", table_name, exc) from exc
        except BotoCoreError as exc:
            raise self._translate_error("insert_one", table_name, exc) from exc

    def find(
        self,
        collection_name: str,
        query: dict[str, Any] | None = None,
        sort_by: str | None = None,
        descending: bool = True,
        limit: int | None = None,
    ) -> list[dict[str, Any]]:
        """Query items using GSIs wherever available, with consistent fallback sorting."""
        table_name, _ = self._resolve_table_and_pk(collection_name)
        table = self._table(table_name)
        q = dict(query or {})

        try:
            # Indexed query routes
            if collection_name == "resilience_audit_logs":
                ds = q.pop("dataset", None)
                if ds:
                    raw = self._paginated_query(
                        table,
                        Key("dataset").eq(ds),
                        index_name="dataset-timestamp-index",
                        descending=descending,
                        limit=limit,
                        filter_query=q or None,
                    )
                else:
                    raw = self._paginated_query(
                        table,
                        Key("log_partition").eq("AUDIT"),
                        descending=descending,
                        limit=limit,
                        filter_query=q or None,
                        consistent_read=True,
                    )
                return [self._clean_item(collection_name, it) for it in raw]

            if collection_name == "resilience_backups" and "dataset" in q:
                ds = q.pop("dataset")
                index_name = (
                    "dataset-version-index" if sort_by == "version" else "dataset-created-index"
                )
                raw = self._paginated_query(
                    table,
                    Key("dataset").eq(ds),
                    index_name=index_name,
                    descending=descending,
                    limit=limit,
                    filter_query=q or None,
                )
                return [self._clean_item(collection_name, it) for it in raw]

            if collection_name == "resilience_recovery_reports" and "dataset" in q:
                ds = q.pop("dataset")
                raw = self._paginated_query(
                    table,
                    Key("dataset").eq(ds),
                    index_name="dataset-started-index",
                    descending=descending,
                    limit=limit,
                    filter_query=q or None,
                )
                return [self._clean_item(collection_name, it) for it in raw]

            # Small metadata table scan + deterministic in-memory sort when cross-partition
            raw = self._paginated_scan(table, filter_query=q or None, consistent_read=True)
            cleaned = [self._clean_item(collection_name, it) for it in raw]
            if sort_by:
                cleaned.sort(key=lambda d: (d.get(sort_by) is None, d.get(sort_by, "")), reverse=descending)
            if limit is not None and limit > 0:
                cleaned = cleaned[:limit]
            return cleaned

        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("find", table_name, exc) from exc

    def _query_to_key(self, collection_name: str, query: dict[str, Any]) -> dict[str, Any] | None:
        table_name, pk_name = self._resolve_table_and_pk(collection_name)
        if collection_name == "resilience_scheduler_state" and "scheduler_id" in query:
            return {"state_key": f"SCHEDULER#{query['scheduler_id']}"}
        if collection_name == "resilience_restore_sessions" and "backup_id" in query:
            return {"state_key": f"RESTORE_SESSION#{query['backup_id']}"}
        if pk_name in query and len(query) == 1:
            return {pk_name: query[pk_name]}
        return None

    def find_one(self, collection_name: str, query: dict[str, Any]) -> dict[str, Any] | None:
        """Return a single matching item using ConsistentRead get_item when PK is provided."""
        table_name, _ = self._resolve_table_and_pk(collection_name)
        table = self._table(table_name)
        key = self._query_to_key(collection_name, query)

        try:
            if key is not None:
                resp = table.get_item(Key=_to_ddb(key), ConsistentRead=True)
                item = resp.get("Item")
                return self._clean_item(collection_name, item) if item is not None else None

            matches = self.find(collection_name, query=query, limit=1)
            return matches[0] if matches else None
        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("find_one", table_name, exc) from exc

    def update_one(
        self,
        collection_name: str,
        query: dict[str, Any],
        updates: dict[str, Any],
        upsert: bool = False,
    ) -> bool:
        """Update attributes on the matching item (with optional upsert)."""
        if not updates:
            return True
        table_name, pk_name = self._resolve_table_and_pk(collection_name)
        table = self._table(table_name)
        key = self._query_to_key(collection_name, query)
        if key is None:
            found = self.find_one(collection_name, query)
            if found is None:
                if not upsert:
                    return False
                merged = {**query, **updates}
                self.insert_one(collection_name, merged)
                return True
            key = {pk_name: found[pk_name]}

        clean_updates = {
            k: _to_ddb(v)
            for k, v in updates.items()
            if k != pk_name and k != "state_key"
        }
        if not clean_updates:
            return True

        expr_names: dict[str, str] = {}
        expr_values: dict[str, Any] = {}
        assignments: list[str] = []
        for idx, (attr, val) in enumerate(clean_updates.items()):
            name_ph = f"#k{idx}"
            val_ph = f":v{idx}"
            expr_names[name_ph] = attr
            expr_values[val_ph] = val
            assignments.append(f"{name_ph} = {val_ph}")

        kwargs: dict[str, Any] = {
            "Key": _to_ddb(key),
            "UpdateExpression": "SET " + ", ".join(assignments),
            "ExpressionAttributeNames": expr_names,
            "ExpressionAttributeValues": expr_values,
        }
        if not upsert:
            kwargs["ConditionExpression"] = f"attribute_exists({pk_name})"

        try:
            table.update_item(**kwargs)
            return True
        except ClientError as exc:
            if not upsert and self._error_code(exc) == "ConditionalCheckFailedException":
                return False
            raise self._translate_error("update_one", table_name, exc) from exc
        except BotoCoreError as exc:
            raise self._translate_error("update_one", table_name, exc) from exc

    def delete_one(self, collection_name: str, query: dict[str, Any]) -> bool:
        """Delete a single item matching query."""
        table_name, pk_name = self._resolve_table_and_pk(collection_name)
        table = self._table(table_name)
        key = self._query_to_key(collection_name, query)
        if key is None:
            found = self.find_one(collection_name, query)
            if found is None:
                return False
            key = {pk_name: found[pk_name]}

        try:
            resp = table.delete_item(Key=_to_ddb(key), ReturnValues="ALL_OLD")
            return bool(resp.get("Attributes"))
        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("delete_one", table_name, exc) from exc

    def drop_test_collection(self, collection_name: str) -> None:
        """Clear all items in an isolated recovery test table without dropping production tables."""
        if not collection_name.startswith(SAFE_TEST_PREFIXES):
            raise RestoreSafetyError(
                f"Refusing to clear non-test table '{collection_name}'. "
                f"Only test targets prefixed with {SAFE_TEST_PREFIXES} may be cleared."
            )
        table_name, pk_name = self._resolve_table_and_pk(collection_name)
        table = self._table(table_name)

        try:
            kwargs: dict[str, Any] = {
                "ProjectionExpression": "#pk",
                "ExpressionAttributeNames": {"#pk": pk_name},
                "ConsistentRead": True,
            }
            keys_to_delete: list[dict[str, Any]] = []
            while True:
                resp = table.scan(**kwargs)
                keys_to_delete.extend(resp.get("Items", []))
                last_key = resp.get("LastEvaluatedKey")
                if not last_key:
                    break
                kwargs["ExclusiveStartKey"] = last_key

            if keys_to_delete:
                with table.batch_writer() as batch:
                    for item_key in keys_to_delete:
                        batch.delete_item(Key={pk_name: item_key[pk_name]})
        except ClientError as exc:
            if self._error_code(exc) == "ResourceNotFoundException":
                raise DatabaseConnectionError(
                    f"Isolated recovery table '{table_name}' does not exist in DynamoDB."
                ) from exc
            raise self._translate_error("drop_test_collection", table_name, exc) from exc
        except BotoCoreError as exc:
            raise self._translate_error("drop_test_collection", table_name, exc) from exc
