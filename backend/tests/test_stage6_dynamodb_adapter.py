"""Stage 6 tests: DynamoDBAdapter CRUD, GSI queries, pagination, decimals, and safety guards."""

from __future__ import annotations

import sys
from decimal import Decimal
from pathlib import Path

import boto3
import pytest
from botocore.stub import ANY, Stubber

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.adapters.database.dynamodb_adapter import DynamoDBAdapter
from app.core.aws_clients import DEFAULT_BOTO_CONFIG
from app.core.config import Settings
from app.core.exceptions import (
    DatabaseConnectionError,
    DuplicateRecordError,
    RestoreSafetyError,
)
from app.factory import create_database_adapter


def _make_stubbed_ddb(monkeypatch):
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    session = boto3.Session(
        aws_access_key_id="DUMMY_STUB_KEY",
        aws_secret_access_key="DUMMY_STUB_SECRET",
        region_name="us-east-1",
    )
    resource = session.resource("dynamodb", config=DEFAULT_BOTO_CONFIG)
    client = session.client("dynamodb", config=DEFAULT_BOTO_CONFIG)
    res_stub = Stubber(resource.meta.client)
    cli_stub = Stubber(client)
    adapter = DynamoDBAdapter(ddb_resource=resource, ddb_client=client, table_prefix="resilience_")
    return adapter, res_stub, cli_stub


def test_stage6_insert_and_retrieve_dataset_with_duplicate_guard(monkeypatch):
    adapter, res_stub, _ = _make_stubbed_ddb(monkeypatch)

    # 1. Insert dataset succeeds
    res_stub.add_response(
        "put_item",
        {},
        {
            "TableName": "resilience_datasets",
            "Item": {"dataset_name": "customers", "retention_days": 30},
            "ConditionExpression": "attribute_not_exists(dataset_name)",
        },
    )
    # 2. Retrieve dataset via ConsistentRead get_item
    res_stub.add_response(
        "get_item",
        {"Item": {"dataset_name": {"S": "customers"}, "retention_days": {"N": "30"}}},
        {
            "TableName": "resilience_datasets",
            "Key": {"dataset_name": "customers"},
            "ConsistentRead": True,
        },
    )
    # 3. Duplicate insert triggers ConditionalCheckFailedException -> DuplicateRecordError
    res_stub.add_client_error(
        "put_item",
        service_error_code="ConditionalCheckFailedException",
        service_message="Conditional check failed",
    )

    with res_stub:
        pk = adapter.insert_one("resilience_datasets", {"dataset_name": "customers", "retention_days": 30})
        assert pk == "customers"
        got = adapter.find_one("resilience_datasets", {"dataset_name": "customers"})
        assert got == {"dataset_name": "customers", "retention_days": 30}
        with pytest.raises(DuplicateRecordError, match="already exists"):
            adapter.insert_one("resilience_datasets", {"dataset_name": "customers", "retention_days": 30})


def test_stage6_backup_gsi_query_with_pagination_and_update(monkeypatch):
    adapter, res_stub, _ = _make_stubbed_ddb(monkeypatch)

    # Paginated query on dataset-version-index
    res_stub.add_response(
        "query",
        {
            "Items": [{"backup_id": {"S": "BKP_0002"}, "dataset": {"S": "customers"}, "version": {"N": "2"}}],
            "LastEvaluatedKey": {"backup_id": {"S": "BKP_0002"}, "dataset": {"S": "customers"}, "version": {"N": "2"}},
        },
        {
            "TableName": "resilience_backups",
            "IndexName": "dataset-version-index",
            "KeyConditionExpression": ANY,
            "ScanIndexForward": False,
        },
    )
    res_stub.add_response(
        "query",
        {
            "Items": [{"backup_id": {"S": "BKP_0001"}, "dataset": {"S": "customers"}, "version": {"N": "1"}}],
        },
        {
            "TableName": "resilience_backups",
            "IndexName": "dataset-version-index",
            "KeyConditionExpression": ANY,
            "ScanIndexForward": False,
            "ExclusiveStartKey": {"backup_id": "BKP_0002", "dataset": "customers", "version": Decimal("2")},
        },
    )

    # Update validation_status on backup_id
    res_stub.add_response(
        "update_item",
        {},
        {
            "TableName": "resilience_backups",
            "Key": {"backup_id": "BKP_0002"},
            "UpdateExpression": "SET #k0 = :v0",
            "ExpressionAttributeNames": {"#k0": "validation_status"},
            "ExpressionAttributeValues": {":v0": "PASS"},
            "ConditionExpression": "attribute_exists(backup_id)",
        },
    )

    with res_stub:
        rows = adapter.find(
            "resilience_backups",
            query={"dataset": "customers"},
            sort_by="version",
            descending=True,
        )
        assert [r["backup_id"] for r in rows] == ["BKP_0002", "BKP_0001"]
        assert adapter.update_one(
            "resilience_backups",
            {"backup_id": "BKP_0002"},
            {"validation_status": "PASS"},
        ) is True


def test_stage6_float_decimal_conversion_and_audit_key_stripping(monkeypatch):
    adapter, res_stub, _ = _make_stubbed_ddb(monkeypatch)

    # Insert report containing floats -> must convert to Decimal in DynamoDB
    res_stub.add_response(
        "put_item",
        {},
        {
            "TableName": "resilience_recovery_reports",
            "Item": {
                "report_id": "REP_01",
                "total_rto_seconds": Decimal("0.125"),
                "records_expected": 5,
            },
            "ConditionExpression": "attribute_not_exists(report_id)",
        },
    )
    # Audit log with dataset=None -> omits dataset attribute so GSI never receives NULL
    res_stub.add_response(
        "put_item",
        {},
        {
            "TableName": "resilience_audit_logs",
            "Item": {
                "event_id": "EVT_1",
                "timestamp": "2026-12-22T10:00:00+00:00",
                "event_type": "SYSTEM_OK",
                "severity": "INFO",
                "message": "ok",
                "log_partition": "AUDIT",
                "timestamp_event_id": "2026-12-22T10:00:00+00:00#EVT_1",
            },
            "ConditionExpression": "attribute_not_exists(log_partition) AND attribute_not_exists(timestamp_event_id)",
        },
    )

    with res_stub:
        assert (
            adapter.insert_one(
                "resilience_recovery_reports",
                {"report_id": "REP_01", "total_rto_seconds": 0.125, "records_expected": 5},
            )
            == "REP_01"
        )
        assert (
            adapter.insert_one(
                "resilience_audit_logs",
                {
                    "event_id": "EVT_1",
                    "timestamp": "2026-12-22T10:00:00+00:00",
                    "event_type": "SYSTEM_OK",
                    "severity": "INFO",
                    "dataset": None,
                    "message": "ok",
                },
            )
            == "EVT_1"
        )


def test_stage6_drop_test_collection_safety_and_throttling_translation(monkeypatch):
    adapter, res_stub, cli_stub = _make_stubbed_ddb(monkeypatch)

    # Production table must NEVER be cleared
    with pytest.raises(RestoreSafetyError, match="Refusing to clear non-test table"):
        adapter.drop_test_collection("customers")

    # Throttling / SDK error translated cleanly into DatabaseConnectionError
    cli_stub.add_client_error(
        "describe_table",
        service_error_code="ProvisionedThroughputExceededException",
        service_message="Rate exceeded",
    )
    with cli_stub, pytest.raises(DatabaseConnectionError, match="ProvisionedThroughputExceededException"):
        adapter.ping()

    # Factory creates DynamoDBAdapter in AWS mode
    aws_cfg = Settings(app_mode="AWS", aws_region="us-east-1", dynamodb_table_prefix="resilience_")
    assert isinstance(create_database_adapter(aws_cfg), DynamoDBAdapter)
