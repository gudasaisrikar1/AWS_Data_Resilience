"""Stages 7-9 tests: End-to-end AWS Backup, SHA-256 Checksum, Restore, and Validation workflows."""

from __future__ import annotations

import hashlib
import io
import json
import sys
import uuid
from copy import deepcopy
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from boto3.dynamodb.conditions import Attr, Key
from botocore.exceptions import ClientError
from botocore.response import StreamingBody

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.adapters.database.dynamodb_adapter import DynamoDBAdapter
from app.adapters.storage.s3_adapter import S3StorageAdapter
from app.container import AppContainer
from app.core.config import Settings
from app.models.schemas import DatasetCreateRequest


class _FakeS3Client:
    """In-memory S3 emulator matching Boto3 S3 client semantics (versioning + SSE-S3)."""

    def __init__(self) -> None:
        self.objects: dict[tuple[str, str], list[dict[str, Any]]] = {}
        self.fail_next_put = False

    def head_object(self, Bucket: str, Key: str) -> dict[str, Any]:
        versions = self.objects.get((Bucket, Key), [])
        if not versions or versions[-1].get("deleted"):
            raise ClientError(
                {"Error": {"Code": "404", "Message": "Not Found"}, "ResponseMetadata": {"HTTPStatusCode": 404}},
                "HeadObject",
            )
        latest = versions[-1]
        return {
            "ContentLength": len(latest["Body"]),
            "VersionId": latest["VersionId"],
            "ServerSideEncryption": latest["ServerSideEncryption"],
            "ETag": f'"{latest["ETag"]}"',
            "LastModified": latest["LastModified"],
        }

    def put_object(
        self,
        Bucket: str,
        Key: str,
        Body: bytes,
        ContentType: str = "application/json",
        ServerSideEncryption: str = "AES256",
    ) -> dict[str, Any]:
        if self.fail_next_put:
            self.fail_next_put = False
            raise ClientError(
                {"Error": {"Code": "ServiceUnavailable", "Message": "Simulated S3 outage"}},
                "PutObject",
            )
        ver_id = f"s3v_{uuid.uuid4().hex[:8]}"
        # Intentionally use MD5 for ETag (different from SHA-256!) to prove SHA-256 never trusts ETag
        etag = hashlib.md5(Body).hexdigest()
        entry = {
            "Body": bytes(Body),
            "VersionId": ver_id,
            "ServerSideEncryption": ServerSideEncryption,
            "ETag": etag,
            "LastModified": datetime.now(timezone.utc),
            "deleted": False,
        }
        self.objects.setdefault((Bucket, Key), []).append(entry)
        return {
            "VersionId": ver_id,
            "ServerSideEncryption": ServerSideEncryption,
            "ETag": f'"{etag}"',
        }

    def get_object(self, Bucket: str, Key: str) -> dict[str, Any]:
        versions = self.objects.get((Bucket, Key), [])
        if not versions or versions[-1].get("deleted"):
            raise ClientError(
                {"Error": {"Code": "NoSuchKey", "Message": "The specified key does not exist."}},
                "GetObject",
            )
        data = versions[-1]["Body"]
        return {"Body": StreamingBody(io.BytesIO(data), len(data))}

    def delete_object(self, Bucket: str, Key: str, VersionId: str | None = None) -> dict[str, Any]:
        versions = self.objects.get((Bucket, Key), [])
        if not versions:
            return {}
        if VersionId:
            self.objects[(Bucket, Key)] = [v for v in versions if v["VersionId"] != VersionId]
        else:
            versions.append(
                {
                    "Body": b"",
                    "VersionId": f"dm_{uuid.uuid4().hex[:6]}",
                    "ServerSideEncryption": "AES256",
                    "ETag": "",
                    "LastModified": datetime.now(timezone.utc),
                    "deleted": True,
                }
            )
        return {}


class _FakeBatchWriter:
    def __init__(self, table: "_FakeDynamoTable") -> None:
        self._table = table

    def __enter__(self) -> "_FakeBatchWriter":
        return self

    def __exit__(self, *_args: Any) -> None:
        return None

    def put_item(self, Item: dict[str, Any]) -> None:
        self._table.put_item(Item=Item)

    def delete_item(self, Key: dict[str, Any]) -> None:
        self._table.delete_item(Key=Key)


class _FakeDynamoTable:
    """In-memory DynamoDB Table supporting PKs, GSIs, Conditions, and Pagination."""

    def __init__(self, name: str, pk_name: str, sk_name: str | None = None) -> None:
        self.name = name
        self.pk_name = pk_name
        self.sk_name = sk_name
        self.items: dict[tuple[Any, ...], dict[str, Any]] = {}
        self.fail_next_put = False

    def _item_key(self, item: dict[str, Any]) -> tuple[Any, ...]:
        if self.sk_name:
            return (item[self.pk_name], item[self.sk_name])
        return (item[self.pk_name],)

    def put_item(self, Item: dict[str, Any], ConditionExpression: str | None = None) -> dict[str, Any]:
        if self.fail_next_put:
            self.fail_next_put = False
            raise ClientError(
                {"Error": {"Code": "ProvisionedThroughputExceededException", "Message": "Simulated DDB write failure"}},
                "PutItem",
            )
        k = self._item_key(Item)
        if ConditionExpression and "attribute_not_exists" in ConditionExpression and k in self.items:
            raise ClientError(
                {"Error": {"Code": "ConditionalCheckFailedException", "Message": "Duplicate key"}},
                "PutItem",
            )
        self.items[k] = deepcopy(Item)
        return {}

    def get_item(self, Key: dict[str, Any], ConsistentRead: bool = False) -> dict[str, Any]:
        k = self._item_key(Key)
        item = self.items.get(k)
        return {"Item": deepcopy(item)} if item is not None else {}

    def update_item(
        self,
        Key: dict[str, Any],
        UpdateExpression: str,
        ExpressionAttributeNames: dict[str, str],
        ExpressionAttributeValues: dict[str, Any],
        ConditionExpression: str | None = None,
    ) -> dict[str, Any]:
        k = self._item_key(Key)
        if ConditionExpression and "attribute_exists" in ConditionExpression and k not in self.items:
            raise ClientError(
                {"Error": {"Code": "ConditionalCheckFailedException", "Message": "Item missing"}},
                "UpdateItem",
            )
        row = self.items.setdefault(k, deepcopy(Key))
        for placeholder, attr_name in ExpressionAttributeNames.items():
            val_placeholder = placeholder.replace("#k", ":v")
            row[attr_name] = deepcopy(ExpressionAttributeValues[val_placeholder])
        return {}

    def delete_item(self, Key: dict[str, Any], ReturnValues: str = "NONE") -> dict[str, Any]:
        k = self._item_key(Key)
        old = self.items.pop(k, None)
        if ReturnValues == "ALL_OLD" and old is not None:
            return {"Attributes": old}
        return {}

    def batch_writer(self) -> _FakeBatchWriter:
        return _FakeBatchWriter(self)

    @staticmethod
    def _matches_filter(item: dict[str, Any], expr: Any) -> bool:
        if expr is None:
            return True
        if hasattr(expr, "expression_operator"):
            op = expr.expression_operator
            if op == "AND":
                return all(_FakeDynamoTable._matches_filter(item, sub) for sub in expr._values)
            if op == "=":
                attr, val = expr._values
                return item.get(attr.name) == val
        return True

    def scan(self, **kwargs: Any) -> dict[str, Any]:
        rows = [deepcopy(v) for v in self.items.values()]
        flt = kwargs.get("FilterExpression")
        if flt is not None:
            rows = [r for r in rows if self._matches_filter(r, flt)]
        if kwargs.get("Select") == "COUNT":
            return {"Count": len(rows)}
        return {"Items": rows}

    def query(self, **kwargs: Any) -> dict[str, Any]:
        key_cond = kwargs["KeyConditionExpression"]
        attr, expected_val = key_cond._values
        rows = [deepcopy(v) for v in self.items.values() if v.get(attr.name) == expected_val]
        index_name = kwargs.get("IndexName")
        sort_map = {
            "dataset-version-index": "version",
            "dataset-created-index": "created_at",
            "dataset-started-index": "restore_started_at",
            "dataset-timestamp-index": "timestamp_event_id",
            None: self.sk_name,
        }
        sk_field = sort_map.get(index_name)
        if sk_field:
            rows.sort(key=lambda r: r.get(sk_field, ""), reverse=not kwargs.get("ScanIndexForward", True))
        flt = kwargs.get("FilterExpression")
        if flt is not None:
            rows = [r for r in rows if self._matches_filter(r, flt)]
        limit = kwargs.get("Limit")
        if limit:
            rows = rows[:limit]
        return {"Items": rows}


class _FakeDynamoResourceAndClient:
    def __init__(self) -> None:
        self.tables: dict[str, _FakeDynamoTable] = {
            "resilience_datasets": _FakeDynamoTable("resilience_datasets", "dataset_name"),
            "resilience_backups": _FakeDynamoTable("resilience_backups", "backup_id"),
            "resilience_recovery_reports": _FakeDynamoTable("resilience_recovery_reports", "report_id"),
            "resilience_audit_logs": _FakeDynamoTable("resilience_audit_logs", "log_partition", "timestamp_event_id"),
            "resilience_state": _FakeDynamoTable("resilience_state", "state_key"),
            "customers": _FakeDynamoTable("customers", "_id"),
            "resilience_restore_test_customers": _FakeDynamoTable("resilience_restore_test_customers", "_id"),
            "empty_orders": _FakeDynamoTable("empty_orders", "_id"),
            "resilience_restore_test_empty_orders": _FakeDynamoTable("resilience_restore_test_empty_orders", "_id"),
        }

    def Table(self, name: str) -> _FakeDynamoTable:
        return self.tables[name]

    def describe_table(self, TableName: str) -> dict[str, Any]:
        return {"Table": {"TableName": TableName, "TableStatus": "ACTIVE"}}

    def list_tables(self, **_kwargs: Any) -> dict[str, Any]:
        return {"TableNames": sorted(self.tables.keys())}


@pytest.fixture()
def aws_container(tmp_path: Path):
    s3_client = _FakeS3Client()
    ddb_backend = _FakeDynamoResourceAndClient()
    settings = Settings(
        app_mode="AWS",
        aws_region="us-east-1",
        s3_backup_bucket="resilience-aws-test-bucket",
        s3_key_prefix="backups",
        dynamodb_table_prefix="resilience_",
        backup_dir=tmp_path / "unused_local_backups",
        reports_dir=tmp_path / "unused_local_reports",
        log_dir=tmp_path / "unused_local_logs",
    )
    db = DynamoDBAdapter(ddb_resource=ddb_backend, ddb_client=ddb_backend, table_prefix="resilience_")
    storage = S3StorageAdapter(s3_client=s3_client, bucket_name="resilience-aws-test-bucket", key_prefix="backups")
    container = AppContainer(settings=settings, db=db, storage=storage)
    return container, s3_client, ddb_backend


def test_stage7_aws_backup_s3_versionid_idempotency_and_rollback(aws_container):
    container, s3_client, ddb = aws_container
    container.datasets.create_dataset(
        DatasetCreateRequest(
            dataset_name="customers",
            classification="Critical",
            backup_frequency="daily",
            retention_days=30,
            seed_count=4,
        )
    )

    # 1. Successful AWS backup with S3 VersionId + idempotency key
    bkp = container.backups.create_backup("customers", trigger_type="scheduled", idempotency_key="eb-evt-100")
    assert bkp.status == "SUCCESS"
    assert bkp.version == 1
    assert bkp.s3_version_id is not None
    assert bkp.storage_location.startswith("s3://resilience-aws-test-bucket/backups/customers/")

    # 2. Retry with same idempotency_key does NOT create a duplicate backup or S3 upload
    retry_bkp = container.backups.create_backup("customers", trigger_type="scheduled", idempotency_key="eb-evt-100")
    assert retry_bkp.backup_id == bkp.backup_id
    assert len(container.backups.list_backups("customers")) == 1

    # 3. Failed S3 upload -> records FAILED metadata and writes zero S3 objects
    s3_client.fail_next_put = True
    failed_s3 = container.backups.create_backup("customers")
    assert failed_s3.status == "FAILED"
    assert "Simulated S3 outage" in (failed_s3.error_message or "")

    # 4. S3 upload succeeds but DynamoDB metadata write fails -> rolls back S3 object!
    ddb.tables["resilience_backups"].fail_next_put = True
    failed_ddb = container.backups.create_backup("customers")
    assert failed_ddb.status == "FAILED"
    assert not container.storage.exists(failed_ddb.storage_key)

    # 5. AWS mode must NOT create local ./reports or ./logs directories
    assert not container.settings.reports_dir.exists()
    assert not container.settings.log_dir.exists()


def test_stage8_and_9_s3_checksum_tamper_detection_and_isolated_dynamodb_restore(aws_container):
    container, s3_client, ddb = aws_container
    container.datasets.create_dataset(
        DatasetCreateRequest(dataset_name="customers", classification="Critical", seed_count=5)
    )
    bkp = container.backups.create_backup("customers")

    # Modify production DynamoDB AFTER backup to prove restore targets isolated table only
    container.datasets.seed_records("customers", 2)
    assert container.db.count_records("customers") == 7

    # Stage 8: Checksum verification streams from S3 (independent of MD5 ETag)
    chk = container.checksums.verify_backup(bkp.backup_id)
    assert chk.status == "PASS"

    # Stage 9: Restore into resilience_restore_test_customers, validate canonical JSON, measure real RTO
    report = container.reporting.run_full_recovery_test(bkp.backup_id)
    assert report.checksum_status == "PASS"
    assert report.restore_status == "SUCCESS"
    assert report.validation_status == "PASS"
    assert report.overall_recovery_status == "PASS"
    assert report.records_expected == 5
    assert report.records_recovered == 5
    assert report.total_rto_seconds >= 0.0
    assert container.db.count_records("customers") == 7
    assert container.db.count_records("restore_test_customers") == 5

    # Simulate S3 snapshot tampering -> Checksum FAIL and restore aborts safely
    s3_key = f"backups/{bkp.storage_key}"
    tampered_bytes = s3_client.objects[("resilience-aws-test-bucket", s3_key)][-1]["Body"] + b" "
    s3_client.objects[("resilience-aws-test-bucket", s3_key)][-1]["Body"] = tampered_bytes

    bad_report = container.reporting.run_full_recovery_test(bkp.backup_id)
    assert bad_report.checksum_status == "FAIL"
    assert bad_report.restore_status == "FAILED"
    assert bad_report.validation_status == "SKIPPED"
    assert bad_report.overall_recovery_status == "FAIL"


def test_stage9_empty_dataset_aws_backup_and_recovery(aws_container):
    container, _, _ = aws_container
    container.datasets.create_dataset(
        DatasetCreateRequest(dataset_name="empty_orders", classification="Low", seed_count=0)
    )
    bkp = container.backups.create_backup("empty_orders")
    assert bkp.status == "EMPTY"
    rep = container.reporting.run_full_recovery_test(bkp.backup_id)
    assert rep.overall_recovery_status == "PASS"
    assert rep.records_expected == 0
