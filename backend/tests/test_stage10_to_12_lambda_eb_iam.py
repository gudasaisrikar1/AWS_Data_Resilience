"""Stages 10-12 tests: Lambda handlers, packager, EventBridge scheduling, and IAM policies."""

from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path
from types import SimpleNamespace

import boto3
import pytest
from botocore.stub import Stubber

PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = PROJECT_ROOT / "backend"
LAMBDA_DIR = PROJECT_ROOT / "aws" / "lambda"
INFRA_DIR = PROJECT_ROOT / "aws" / "infrastructure"

for p in (BACKEND_DIR, LAMBDA_DIR, INFRA_DIR):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

from app.core.aws_clients import DEFAULT_BOTO_CONFIG
from app.models.schemas import DatasetCreateRequest
from backup_handler import lambda_handler as backup_lambda
from package_lambdas import build_lambda_zip
from restore_handler import lambda_handler as restore_lambda
from setup_eventbridge import configure_eventbridge_schedule, remove_eventbridge_schedule
from tests.test_stage7_to_9_aws_workflows import (
    _FakeDynamoResourceAndClient,
    _FakeS3Client,
)
from validation_handler import lambda_handler as validation_lambda
from app.adapters.database.dynamodb_adapter import DynamoDBAdapter
from app.adapters.storage.s3_adapter import S3StorageAdapter
from app.container import AppContainer
from app.core.config import Settings


@pytest.fixture()
def lambda_aws_container(tmp_path: Path):
    s3_client = _FakeS3Client()
    ddb = _FakeDynamoResourceAndClient()
    settings = Settings(
        app_mode="AWS",
        aws_region="us-east-1",
        s3_backup_bucket="resilience-aws-test-bucket",
        s3_key_prefix="backups",
        dynamodb_table_prefix="resilience_",
        backup_dir=tmp_path / "unused_backups",
        reports_dir=tmp_path / "unused_reports",
        log_dir=tmp_path / "unused_logs",
    )
    container = AppContainer(
        settings=settings,
        db=DynamoDBAdapter(ddb_resource=ddb, ddb_client=ddb, table_prefix="resilience_"),
        storage=S3StorageAdapter(s3_client=s3_client, bucket_name="resilience-aws-test-bucket"),
    )
    container.datasets.create_dataset(
        DatasetCreateRequest(
            dataset_name="customers",
            classification="Critical",
            backup_frequency="daily",
            retention_days=30,
            seed_count=4,
        )
    )
    return container


def test_stage10_backup_restore_validation_lambdas_end_to_end(lambda_aws_container: AppContainer):
    ctx = SimpleNamespace(aws_request_id="req-eb-001")

    # 1. Targeted Backup Lambda + retry with same aws_request_id (idempotent)
    bkp_resp = backup_lambda({"dataset_name": "customers"}, ctx, container=lambda_aws_container)
    assert bkp_resp["statusCode"] == 200
    bkp_body = json.loads(bkp_resp["body"])
    backup_id = bkp_body["backup_id"]
    assert bkp_body["status"] == "SUCCESS"

    retry_resp = backup_lambda({"dataset_name": "customers"}, ctx, container=lambda_aws_container)
    assert json.loads(retry_resp["body"])["backup_id"] == backup_id

    # 2. Scheduled run-all invocation (like EventBridge trigger)
    sched_resp = backup_lambda({"force": True}, SimpleNamespace(aws_request_id="req-eb-002"), container=lambda_aws_container)
    assert sched_resp["statusCode"] == 200
    assert json.loads(sched_resp["body"])["triggered_count"] == 1

    # 3. Restore Lambda -> writes ONLY to isolated resilience_restore_test_customers
    assert restore_lambda({}, None, container=lambda_aws_container)["statusCode"] == 400
    assert restore_lambda({"backup_id": "BKP_DOES_NOT_EXIST"}, None, container=lambda_aws_container)["statusCode"] == 404

    rst_resp = restore_lambda({"backup_id": backup_id}, None, container=lambda_aws_container)
    assert rst_resp["statusCode"] == 200
    rst_body = json.loads(rst_resp["body"])
    assert rst_body["restore_status"] == "SUCCESS"
    assert rst_body["records_restored"] == 4

    # 4. Separate Validation Lambda reads persisted restore session & validates
    assert validation_lambda({}, None, container=lambda_aws_container)["statusCode"] == 400
    val_resp = validation_lambda({"backup_id": backup_id}, None, container=lambda_aws_container)
    assert val_resp["statusCode"] == 200
    val_body = json.loads(val_resp["body"])
    assert val_body["overall_recovery_status"] == "PASS"
    assert val_body["validation_status"] == "PASS"
    assert val_body["records_recovered"] == 4


def test_stage10_lambda_packager_builds_valid_zips(tmp_path: Path):
    for handler in ("backup_handler.py", "restore_handler.py", "validation_handler.py"):
        zp = build_lambda_zip(handler, output_dir=tmp_path)
        assert zp.is_file()
        with zipfile.ZipFile(zp, "r") as zf:
            names = set(zf.namelist())
            assert handler in names
            assert "app/container.py" in names
            assert "app/adapters/storage/s3_adapter.py" in names
            assert "app/adapters/database/dynamodb_adapter.py" in names


def test_stage11_eventbridge_rule_and_cost_guard(monkeypatch):
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    session = boto3.Session(
        aws_access_key_id="DUMMY_STUB_KEY",
        aws_secret_access_key="DUMMY_STUB_SECRET",
        region_name="us-east-1",
    )
    events_client = session.client("events", config=DEFAULT_BOTO_CONFIG)
    lambda_client = session.client("lambda", config=DEFAULT_BOTO_CONFIG)
    ev_stub = Stubber(events_client)
    lm_stub = Stubber(lambda_client)

    lambda_arn = "arn:aws:lambda:us-east-1:123456789012:function:resilience-backup"
    rule_arn = "arn:aws:events:us-east-1:123456789012:rule/resilience-scheduled-backups"

    with pytest.raises(ValueError, match="sub-minute"):
        configure_eventbridge_schedule(
            events_client, lambda_client, lambda_arn, schedule_expression="rate(1 minute)"
        )

    ev_stub.add_response(
        "put_rule",
        {"RuleArn": rule_arn},
        {
            "Name": "resilience-scheduled-backups",
            "ScheduleExpression": "rate(1 day)",
            "State": "ENABLED",
            "Description": "Scheduled backup trigger for Data Resilience Plane",
        },
    )
    lm_stub.add_response(
        "add_permission",
        {"Statement": "{}"},
        {
            "FunctionName": lambda_arn,
            "StatementId": "resilience-scheduled-backups-invoke",
            "Action": "lambda:InvokeFunction",
            "Principal": "events.amazonaws.com",
            "SourceArn": rule_arn,
        },
    )
    ev_stub.add_response(
        "put_targets",
        {"FailedEntryCount": 0, "FailedEntries": []},
        {
            "Rule": "resilience-scheduled-backups",
            "Targets": [
                {
                    "Id": "BackupLambdaTarget",
                    "Arn": lambda_arn,
                    "Input": '{"force": false}',
                    "RetryPolicy": {"MaximumRetryAttempts": 2, "MaximumEventAgeInSeconds": 3600},
                }
            ],
        },
    )

    # Cleanup calls
    ev_stub.add_response(
        "remove_targets",
        {"FailedEntryCount": 0, "FailedEntries": []},
        {"Rule": "resilience-scheduled-backups", "Ids": ["BackupLambdaTarget"]},
    )
    lm_stub.add_response(
        "remove_permission",
        {},
        {"FunctionName": lambda_arn, "StatementId": "resilience-scheduled-backups-invoke"},
    )
    ev_stub.add_response("delete_rule", {}, {"Name": "resilience-scheduled-backups"})

    with ev_stub, lm_stub:
        cfg_res = configure_eventbridge_schedule(events_client, lambda_client, lambda_arn)
        assert cfg_res["state"] == "ENABLED"
        del_res = remove_eventbridge_schedule(events_client, lambda_client, lambda_arn)
        assert del_res["deleted"] is True


def test_stage12_iam_policies_enforce_least_privilege():
    policy_files = [
        "iam_ec2_role_policy.json",
        "iam_lambda_backup_policy.json",
        "iam_lambda_restore_policy.json",
        "iam_lambda_validation_policy.json",
        "iam_trust_ec2.json",
        "iam_trust_lambda.json",
    ]
    parsed = {}
    for filename in policy_files:
        data = json.loads((INFRA_DIR / filename).read_text(encoding="utf-8"))
        assert "Statement" in data
        parsed[filename] = data

    # No wildcard Action="*" or Resource="*" in any permission policy
    for name in (
        "iam_ec2_role_policy.json",
        "iam_lambda_backup_policy.json",
        "iam_lambda_restore_policy.json",
        "iam_lambda_validation_policy.json",
    ):
        for stmt in parsed[name]["Statement"]:
            actions = stmt["Action"] if isinstance(stmt["Action"], list) else [stmt["Action"]]
            resources = stmt["Resource"] if isinstance(stmt["Resource"], list) else [stmt["Resource"]]
            assert "*" not in actions
            assert "AdministratorAccess" not in str(stmt)
            assert "*" not in resources

    # Backup, Restore, and Validation Lambdas must NOT have s3:DeleteObject
    for lname in (
        "iam_lambda_backup_policy.json",
        "iam_lambda_restore_policy.json",
        "iam_lambda_validation_policy.json",
    ):
        all_actions = {
            a
            for stmt in parsed[lname]["Statement"]
            for a in (stmt["Action"] if isinstance(stmt["Action"], list) else [stmt["Action"]])
        }
        assert "s3:DeleteObject" not in all_actions

    # Restore and Validation Lambdas must NOT reference production table/customers
    for lname in ("iam_lambda_restore_policy.json", "iam_lambda_validation_policy.json"):
        raw = json.dumps(parsed[lname])
        assert "table/customers" not in raw
        assert "table/orders" not in raw
