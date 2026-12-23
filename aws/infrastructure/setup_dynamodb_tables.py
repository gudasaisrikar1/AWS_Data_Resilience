"""Stage 4: Provision, verify, and safely clean up DynamoDB tables and GSIs via Boto3."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from botocore.exceptions import ClientError

PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.aws_clients import create_boto3_session, get_dynamodb_client
from app.core.config import Settings, get_settings


def build_table_definitions(
    table_prefix: str = "resilience_",
    billing_mode: str = "PAY_PER_REQUEST",
    rcu: int = 2,
    wcu: int = 2,
) -> list[dict[str, Any]]:
    """Return CreateTable parameter dicts for all core resilience and sample tables."""

    def _throughput() -> dict[str, Any]:
        if billing_mode == "PROVISIONED":
            return {"ReadCapacityUnits": rcu, "WriteCapacityUnits": wcu}
        return {}

    def _base(
        name: str,
        attrs: list[dict[str, str]],
        key_schema: list[dict[str, str]],
        gsis: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        spec: dict[str, Any] = {
            "TableName": name,
            "AttributeDefinitions": attrs,
            "KeySchema": key_schema,
            "BillingMode": billing_mode,
        }
        if billing_mode == "PROVISIONED":
            spec["ProvisionedThroughput"] = _throughput()
        if gsis:
            for gsi in gsis:
                if billing_mode == "PROVISIONED":
                    gsi["ProvisionedThroughput"] = _throughput()
            spec["GlobalSecondaryIndexes"] = gsis
        return spec

    return [
        _base(
            f"{table_prefix}datasets",
            [{"AttributeName": "dataset_name", "AttributeType": "S"}],
            [{"AttributeName": "dataset_name", "KeyType": "HASH"}],
        ),
        _base(
            f"{table_prefix}backups",
            [
                {"AttributeName": "backup_id", "AttributeType": "S"},
                {"AttributeName": "dataset", "AttributeType": "S"},
                {"AttributeName": "version", "AttributeType": "N"},
                {"AttributeName": "created_at", "AttributeType": "S"},
            ],
            [{"AttributeName": "backup_id", "KeyType": "HASH"}],
            gsis=[
                {
                    "IndexName": "dataset-version-index",
                    "KeySchema": [
                        {"AttributeName": "dataset", "KeyType": "HASH"},
                        {"AttributeName": "version", "KeyType": "RANGE"},
                    ],
                    "Projection": {"ProjectionType": "ALL"},
                },
                {
                    "IndexName": "dataset-created-index",
                    "KeySchema": [
                        {"AttributeName": "dataset", "KeyType": "HASH"},
                        {"AttributeName": "created_at", "KeyType": "RANGE"},
                    ],
                    "Projection": {"ProjectionType": "ALL"},
                },
            ],
        ),
        _base(
            f"{table_prefix}recovery_reports",
            [
                {"AttributeName": "report_id", "AttributeType": "S"},
                {"AttributeName": "dataset", "AttributeType": "S"},
                {"AttributeName": "restore_started_at", "AttributeType": "S"},
            ],
            [{"AttributeName": "report_id", "KeyType": "HASH"}],
            gsis=[
                {
                    "IndexName": "dataset-started-index",
                    "KeySchema": [
                        {"AttributeName": "dataset", "KeyType": "HASH"},
                        {"AttributeName": "restore_started_at", "KeyType": "RANGE"},
                    ],
                    "Projection": {"ProjectionType": "ALL"},
                }
            ],
        ),
        _base(
            f"{table_prefix}audit_logs",
            [
                {"AttributeName": "log_partition", "AttributeType": "S"},
                {"AttributeName": "timestamp_event_id", "AttributeType": "S"},
                {"AttributeName": "dataset", "AttributeType": "S"},
            ],
            [
                {"AttributeName": "log_partition", "KeyType": "HASH"},
                {"AttributeName": "timestamp_event_id", "KeyType": "RANGE"},
            ],
            gsis=[
                {
                    "IndexName": "dataset-timestamp-index",
                    "KeySchema": [
                        {"AttributeName": "dataset", "KeyType": "HASH"},
                        {"AttributeName": "timestamp_event_id", "KeyType": "RANGE"},
                    ],
                    "Projection": {"ProjectionType": "ALL"},
                }
            ],
        ),
        _base(
            f"{table_prefix}state",
            [{"AttributeName": "state_key", "AttributeType": "S"}],
            [{"AttributeName": "state_key", "KeyType": "HASH"}],
        ),
        _base(
            "customers",
            [{"AttributeName": "_id", "AttributeType": "S"}],
            [{"AttributeName": "_id", "KeyType": "HASH"}],
        ),
        _base(
            f"{table_prefix}restore_test_customers",
            [{"AttributeName": "_id", "AttributeType": "S"}],
            [{"AttributeName": "_id", "KeyType": "HASH"}],
        ),
        _base(
            "orders",
            [{"AttributeName": "_id", "AttributeType": "S"}],
            [{"AttributeName": "_id", "KeyType": "HASH"}],
        ),
        _base(
            f"{table_prefix}restore_test_orders",
            [{"AttributeName": "_id", "AttributeType": "S"}],
            [{"AttributeName": "_id", "KeyType": "HASH"}],
        ),
        _base(
            "transactions",
            [{"AttributeName": "_id", "AttributeType": "S"}],
            [{"AttributeName": "_id", "KeyType": "HASH"}],
        ),
        _base(
            f"{table_prefix}restore_test_transactions",
            [{"AttributeName": "_id", "AttributeType": "S"}],
            [{"AttributeName": "_id", "KeyType": "HASH"}],
        ),
    ]


def ensure_dynamodb_tables(
    ddb_client: Any,
    table_prefix: str = "resilience_",
    billing_mode: str = "PAY_PER_REQUEST",
    wait_active: bool = True,
) -> list[dict[str, Any]]:
    """Create missing DynamoDB tables and optionally wait until ACTIVE."""
    specs = build_table_definitions(table_prefix=table_prefix, billing_mode=billing_mode)
    results: list[dict[str, Any]] = []

    for spec in specs:
        table_name = spec["TableName"]
        try:
            desc = ddb_client.describe_table(TableName=table_name)
            status = desc["Table"]["TableStatus"]
            results.append({"table": table_name, "action": "exists", "status": status})
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code", "")
            if code != "ResourceNotFoundException":
                raise
            ddb_client.create_table(**spec)
            if wait_active:
                waiter = ddb_client.get_waiter("table_exists")
                waiter.wait(TableName=table_name)
            results.append({"table": table_name, "action": "created", "status": "ACTIVE"})

    return results


def verify_dynamodb_roundtrip(ddb_client: Any, table_prefix: str = "resilience_") -> dict[str, Any]:
    """Perform a safe put/get/conditional-put/delete probe on resilience_state."""
    table_name = f"{table_prefix}state"
    probe_key = {"state_key": {"S": "_STAGE4_PROBE"}}

    ddb_client.put_item(
        TableName=table_name,
        Item={
            "state_key": {"S": "_STAGE4_PROBE"},
            "probe_status": {"S": "ok"},
        },
    )

    # Confirm conditional write prevents duplicate key overwrite
    conditional_blocked = False
    try:
        ddb_client.put_item(
            TableName=table_name,
            Item={"state_key": {"S": "_STAGE4_PROBE"}, "probe_status": {"S": "dup"}},
            ConditionExpression="attribute_not_exists(state_key)",
        )
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
            conditional_blocked = True
        else:
            raise

    got = ddb_client.get_item(
        TableName=table_name,
        Key=probe_key,
        ConsistentRead=True,
    )
    value = got.get("Item", {}).get("probe_status", {}).get("S")

    ddb_client.delete_item(TableName=table_name, Key=probe_key)

    return {
        "table": table_name,
        "read_value": value,
        "conditional_write_enforced": conditional_blocked,
        "probe_cleaned": True,
        "roundtrip_ok": value == "ok" and conditional_blocked,
    }


def delete_all_project_tables(
    ddb_client: Any,
    table_prefix: str = "resilience_",
) -> list[dict[str, str]]:
    """Delete all project DynamoDB tables created by Stage 4 (cleanup)."""
    outcomes: list[dict[str, str]] = []
    for spec in build_table_definitions(table_prefix=table_prefix):
        name = spec["TableName"]
        try:
            ddb_client.delete_table(TableName=name)
            outcomes.append({"table": name, "status": "deleting"})
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ResourceNotFoundException":
                outcomes.append({"table": name, "status": "not_found"})
            else:
                raise
    return outcomes


def main() -> None:
    parser = argparse.ArgumentParser(description="Stage 4 DynamoDB table setup & verification")
    parser.add_argument(
        "--billing-mode",
        choices=["PAY_PER_REQUEST", "PROVISIONED"],
        default="PAY_PER_REQUEST",
        help="DynamoDB billing mode (PAY_PER_REQUEST or low-capacity PROVISIONED)",
    )
    parser.add_argument("--verify-only", action="store_true", help="Skip table creation and run probe")
    parser.add_argument("--delete-tables", action="store_true", help="Delete all project tables")
    args = parser.parse_args()

    cfg: Settings = get_settings()
    session = create_boto3_session(cfg)
    ddb = get_dynamodb_client(session)

    if args.delete_tables:
        print(json.dumps(delete_all_project_tables(ddb, cfg.dynamodb_table_prefix), indent=2))
        return

    if not args.verify_only:
        res = ensure_dynamodb_tables(
            ddb,
            table_prefix=cfg.dynamodb_table_prefix,
            billing_mode=args.billing_mode,
        )
        print("TABLES:", json.dumps(res, indent=2))

    print("VERIFY:", json.dumps(verify_dynamodb_roundtrip(ddb, cfg.dynamodb_table_prefix), indent=2))


if __name__ == "__main__":
    main()
