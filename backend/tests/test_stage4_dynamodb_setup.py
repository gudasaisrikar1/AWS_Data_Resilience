"""Stage 4 tests: DynamoDB table schema, GSI definitions, roundtrip & cleanup via Stubber."""

from __future__ import annotations

import sys
from pathlib import Path

import boto3
from botocore.stub import ANY, Stubber

PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = PROJECT_ROOT / "backend"
INFRA_DIR = PROJECT_ROOT / "aws" / "infrastructure"
for path in (BACKEND_DIR, INFRA_DIR):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

from app.core.aws_clients import DEFAULT_BOTO_CONFIG
from setup_dynamodb_tables import (
    build_table_definitions,
    delete_all_project_tables,
    ensure_dynamodb_tables,
    verify_dynamodb_roundtrip,
)


def _make_ddb_client():
    session = boto3.Session(
        aws_access_key_id="DUMMY_STUB_KEY",
        aws_secret_access_key="DUMMY_STUB_SECRET",
        region_name="us-east-1",
    )
    return session.client("dynamodb", config=DEFAULT_BOTO_CONFIG)


def test_stage4_table_definitions_and_gsis():
    specs = {s["TableName"]: s for s in build_table_definitions("resilience_", "PROVISIONED", rcu=2, wcu=2)}
    expected_tables = {
        "resilience_datasets",
        "resilience_backups",
        "resilience_recovery_reports",
        "resilience_audit_logs",
        "resilience_state",
        "customers",
        "resilience_restore_test_customers",
        "orders",
        "resilience_restore_test_orders",
        "transactions",
        "resilience_restore_test_transactions",
    }
    assert set(specs.keys()) == expected_tables

    bkp_gsis = {g["IndexName"] for g in specs["resilience_backups"]["GlobalSecondaryIndexes"]}
    assert bkp_gsis == {"dataset-version-index", "dataset-created-index"}
    assert specs["resilience_backups"]["ProvisionedThroughput"] == {
        "ReadCapacityUnits": 2,
        "WriteCapacityUnits": 2,
    }


def test_stage4_ensure_tables_idempotent_and_creates_missing(monkeypatch):
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    ddb = _make_ddb_client()
    stub = Stubber(ddb)
    specs = build_table_definitions("resilience_")

    # First table already exists; remaining 10 get created
    stub.add_response(
        "describe_table",
        {"Table": {"TableName": specs[0]["TableName"], "TableStatus": "ACTIVE"}},
        {"TableName": specs[0]["TableName"]},
    )
    for spec in specs[1:]:
        stub.add_client_error("describe_table", service_error_code="ResourceNotFoundException")
        stub.add_response(
            "create_table",
            {"TableDescription": {"TableName": spec["TableName"], "TableStatus": "CREATING"}},
            spec,
        )

    with stub:
        res = ensure_dynamodb_tables(ddb, table_prefix="resilience_", wait_active=False)

    assert res[0] == {"table": "resilience_datasets", "action": "exists", "status": "ACTIVE"}
    assert len([r for r in res if r["action"] == "created"]) == 10


def test_stage4_roundtrip_and_conditional_write(monkeypatch):
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    ddb = _make_ddb_client()
    stub = Stubber(ddb)

    stub.add_response(
        "put_item",
        {},
        {
            "TableName": "resilience_state",
            "Item": {"state_key": {"S": "_STAGE4_PROBE"}, "probe_status": {"S": "ok"}},
        },
    )
    stub.add_client_error(
        "put_item",
        service_error_code="ConditionalCheckFailedException",
        service_message="The conditional request failed",
    )
    stub.add_response(
        "get_item",
        {"Item": {"state_key": {"S": "_STAGE4_PROBE"}, "probe_status": {"S": "ok"}}},
        {
            "TableName": "resilience_state",
            "Key": {"state_key": {"S": "_STAGE4_PROBE"}},
            "ConsistentRead": True,
        },
    )
    stub.add_response(
        "delete_item",
        {},
        {"TableName": "resilience_state", "Key": {"state_key": {"S": "_STAGE4_PROBE"}}},
    )

    with stub:
        res = verify_dynamodb_roundtrip(ddb, "resilience_")

    assert res["roundtrip_ok"] is True
    assert res["conditional_write_enforced"] is True


def test_stage4_cleanup_deletes_all_tables(monkeypatch):
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    ddb = _make_ddb_client()
    stub = Stubber(ddb)
    for spec in build_table_definitions("resilience_"):
        stub.add_response(
            "delete_table",
            {"TableDescription": {"TableName": spec["TableName"], "TableStatus": "DELETING"}},
            {"TableName": spec["TableName"]},
        )

    with stub:
        res = delete_all_project_tables(ddb, "resilience_")

    assert len(res) == 11
    assert all(item["status"] == "deleting" for item in res)
