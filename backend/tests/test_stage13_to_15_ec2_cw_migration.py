"""Stages 13-15 tests: EC2 auth/artifacts, CloudWatch log redaction/shipping, and Local->AWS migration."""

from __future__ import annotations

import json
import sys
import uuid
from pathlib import Path
from typing import Any

import boto3
import pytest
from botocore.stub import ANY, Stubber
from fastapi.testclient import TestClient
from pymongo import MongoClient

PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = PROJECT_ROOT / "backend"
MIGRATION_DIR = PROJECT_ROOT / "aws" / "migration"
DEPLOY_DIR = PROJECT_ROOT / "aws" / "deployment"

for p in (BACKEND_DIR, MIGRATION_DIR):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

from app.adapters.database.dynamodb_adapter import DynamoDBAdapter
from app.adapters.database.mongo_adapter import MongoDatabaseAdapter
from app.adapters.storage.local_adapter import LocalStorageAdapter
from app.adapters.storage.s3_adapter import S3StorageAdapter
from app.container import AppContainer, get_container
from app.core.aws_clients import DEFAULT_BOTO_CONFIG
from app.core.config import Settings
from app.main import create_app
from app.models.schemas import DatasetCreateRequest
from app.services.audit_service import AuditService, CloudWatchLogShipper, sanitize_log_details
from migrate_local_to_aws import migrate_local_to_aws
from tests.test_stage7_to_9_aws_workflows import (
    _FakeDynamoResourceAndClient,
    _FakeS3Client,
)


def test_stage13_ec2_deployment_artifacts_and_api_auth_middleware(tmp_path: Path):
    # Verify EC2 deployment files exist and bind FastAPI locally behind Nginx
    service_txt = (DEPLOY_DIR / "resilience-api.service").read_text(encoding="utf-8")
    nginx_txt = (DEPLOY_DIR / "nginx-resilience.conf").read_text(encoding="utf-8")
    deploy_txt = (DEPLOY_DIR / "deploy_ec2.sh").read_text(encoding="utf-8")

    assert "--host 127.0.0.1 --port 8000 --workers 1" in service_txt
    assert "proxy_pass http://127.0.0.1:8000/api/" in nginx_txt
    assert "npm run build" in deploy_txt
    assert "nodejs" in deploy_txt

    # Verify optional API_AUTH_TOKEN protects /api/* while keeping /api/health accessible
    ddb = _FakeDynamoResourceAndClient()
    s3 = _FakeS3Client()
    cfg = Settings(
        app_mode="AWS",
        aws_region="us-east-1",
        s3_backup_bucket="resilience-aws-test-bucket",
        api_auth_token="super-secret-ec2-token",
        backup_dir=tmp_path / "unused_bkp",
        reports_dir=tmp_path / "unused_rep",
        log_dir=tmp_path / "unused_log",
    )
    container = AppContainer(
        settings=cfg,
        db=DynamoDBAdapter(ddb_resource=ddb, ddb_client=ddb, table_prefix="resilience_"),
        storage=S3StorageAdapter(s3_client=s3, bucket_name="resilience-aws-test-bucket"),
        enable_cloudwatch=False,
    )

    test_app = create_app()
    test_app.dependency_overrides[get_container] = lambda: container
    # Swap singleton get_container() return for middleware check
    import app.main as main_mod

    orig_get_container = main_mod.get_container
    main_mod.get_container = lambda: container
    try:
        client = TestClient(test_app)
        assert client.get("/api/health").status_code == 200
        assert client.get("/api/datasets").status_code == 401
        assert client.get("/api/datasets", headers={"X-API-Key": "wrong"}).status_code == 401
        assert (
            client.get(
                "/api/datasets",
                headers={"Authorization": "Bearer super-secret-ec2-token"},
            ).status_code
            == 200
        )
    finally:
        main_mod.get_container = orig_get_container


def test_stage14_cloudwatch_log_redaction_and_shipping(monkeypatch):
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    session = boto3.Session(
        aws_access_key_id="DUMMY_STUB_KEY",
        aws_secret_access_key="DUMMY_STUB_SECRET",
        region_name="us-east-1",
    )
    logs_client = session.client("logs", config=DEFAULT_BOTO_CONFIG)
    stub = Stubber(logs_client)

    stub.add_response("create_log_group", {}, {"logGroupName": "/aws/data-resilience/app"})
    stub.add_response(
        "create_log_stream",
        {},
        {"logGroupName": "/aws/data-resilience/app", "logStreamName": "resilience-events"},
    )
    stub.add_response(
        "put_log_events",
        {"nextSequenceToken": "seq-1"},
        {
            "logGroupName": "/aws/data-resilience/app",
            "logStreamName": "resilience-events",
            "logEvents": ANY,
        },
    )

    ddb = _FakeDynamoResourceAndClient()
    db_adapter = DynamoDBAdapter(ddb_resource=ddb, ddb_client=ddb, table_prefix="resilience_")
    shipper = CloudWatchLogShipper(logs_client=logs_client, log_group="/aws/data-resilience/app")
    audit = AuditService(db=db_adapter, log_dir=None, cloudwatch_shipper=shipper)

    sanitized = sanitize_log_details(
        {
            "aws_secret_access_key": "SHOULD_NOT_LEAK",
            "email": "user@example.com",
            "records": [{"id": 1}],
            "version": 1,
        }
    )
    assert sanitized["aws_secret_access_key"] == "[REDACTED]"
    assert sanitized["email"] == "[REDACTED]"
    assert sanitized["records"] == "[REDACTED]"
    assert sanitized["version"] == 1

    with stub:
        evt = audit.record_event(
            event_type="BACKUP_EXECUTED",
            message="Backup BKP_0001 finished",
            dataset="customers",
            backup_id="BKP_0001",
            details={"aws_access_key_id": "AKIASECRET", "version": 1},
        )
    assert evt.details["aws_access_key_id"] == "[REDACTED]"
    assert evt.details["version"] == 1


def test_stage15_controlled_local_to_aws_migration(tmp_path: Path):
    test_db_name = f"data_resilience_mig_{uuid.uuid4().hex[:8]}"
    local_cfg = Settings(
        app_mode="LOCAL",
        mongo_uri="mongodb://localhost:27017",
        mongo_db_name=test_db_name,
        backup_dir=tmp_path / "local_backups",
        reports_dir=tmp_path / "local_reports",
        local_data_dir=tmp_path / "local_data",
        log_dir=tmp_path / "local_logs",
    )
    local_cfg.ensure_local_directories()

    local_db = MongoDatabaseAdapter(mongo_uri=local_cfg.mongo_uri, db_name=test_db_name)
    local_db.ping()
    local_storage = LocalStorageAdapter(base_dir=local_cfg.backup_dir)
    local_container = AppContainer(settings=local_cfg, db=local_db, storage=local_storage)

    try:
        local_container.datasets.create_dataset(
            DatasetCreateRequest(dataset_name="customers", classification="Critical", seed_count=4)
        )
        valid_bkp = local_container.backups.create_backup("customers")
        corrupt_bkp = local_container.backups.create_backup("customers")

        # Tamper with corrupt_bkp locally to verify migration refuses to upload invalid files
        corrupt_path = Path(local_storage.get_location(corrupt_bkp.storage_key))
        corrupt_path.write_text(corrupt_path.read_text(encoding="utf-8") + " ", encoding="utf-8")

        ddb_backend = _FakeDynamoResourceAndClient()
        s3_backend = _FakeS3Client()
        aws_db = DynamoDBAdapter(ddb_resource=ddb_backend, ddb_client=ddb_backend, table_prefix="resilience_")
        aws_storage = S3StorageAdapter(s3_client=s3_backend, bucket_name="resilience-aws-test-bucket")

        report_file = tmp_path / "migration_report.json"
        report = migrate_local_to_aws(
            local_db=local_db,
            local_storage=local_storage,
            aws_db=aws_db,
            aws_storage=aws_storage,
            migrate_backups=True,
            report_path=report_file,
        )

        assert report["local_source_modified"] is False
        assert report["overall_status"] == "PASS"
        assert report["datasets_migrated"][0]["local_count"] == 4
        assert report["datasets_migrated"][0]["aws_total"] == 4
        assert report["datasets_migrated"][0]["count_verified"] is True

        by_id = {b["backup_id"]: b for b in report["backups_processed"]}
        assert by_id[valid_bkp.backup_id]["status"] == "MIGRATED_VERIFIED"
        assert by_id[valid_bkp.backup_id]["sha256_verified"] is True
        assert by_id[corrupt_bkp.backup_id]["status"] == "SKIPPED_CORRUPT"
        assert not aws_storage.exists(corrupt_bkp.storage_key)

        # Local MongoDB records remain untouched
        assert local_db.count_records("customers") == 4
        assert report_file.is_file()
    finally:
        local_db.close()
        cleanup_client: MongoClient[dict[str, Any]] = MongoClient(local_cfg.mongo_uri)
        cleanup_client.drop_database(test_db_name)
        cleanup_client.close()


def test_stage16_hardcoded_25_row_demo_and_disaster_simulation_in_aws_mode(tmp_path: Path):
    ddb = _FakeDynamoResourceAndClient()
    s3 = _FakeS3Client()
    cfg = Settings(
        app_mode="AWS",
        aws_region="us-east-1",
        s3_backup_bucket="resilience-aws-test-bucket",
        backup_dir=tmp_path / "unused_bkp",
        reports_dir=tmp_path / "unused_rep",
        log_dir=tmp_path / "unused_log",
    )
    container = AppContainer(
        settings=cfg,
        db=DynamoDBAdapter(ddb_resource=ddb, ddb_client=ddb, table_prefix="resilience_"),
        storage=S3StorageAdapter(s3_client=s3, bucket_name="resilience-aws-test-bucket"),
        enable_cloudwatch=False,
    )
    test_app = create_app()
    import app.main as main_mod

    orig_get_container = main_mod.get_container
    main_mod.get_container = lambda: container
    test_app.dependency_overrides[get_container] = lambda: container
    try:
        client = TestClient(test_app)

        # 1. Load 25 hardcoded customer records
        load_res = client.post("/api/demo/load-hardcoded", json={"dataset_name": "customers"})
        assert load_res.status_code == 200
        assert load_res.json()["record_count"] == 25

        # 2. Create verified snapshot backup in S3 + DynamoDB
        bkp = client.post("/api/backups", json={"dataset_name": "customers"}).json()
        assert bkp["record_count"] == 25
        backup_id = bkp["backup_id"]

        # 3. Simulate accidental deletion of 5 live rows (25 -> 20)
        dis_res = client.post(
            "/api/demo/disaster",
            json={"dataset_name": "customers", "mode": "delete_rows", "count": 5},
        )
        assert dis_res.status_code == 200
        assert dis_res.json()["remaining_count"] == 20

        # 4. Compare live (20) vs clean backup (25) -> detects exact 5 missing rows
        cmp_res = client.post("/api/demo/compare-live", json={"backup_id": backup_id}).json()
        assert cmp_res["in_sync"] is False
        assert cmp_res["backup_count"] == 25
        assert cmp_res["live_count"] == 20
        assert len(cmp_res["missing_in_live"]) == 5

        # 5. Run isolated recovery drill -> restores all 25 rows safely into restore_test_customers
        rep = client.post("/api/recovery/run", json={"backup_id": backup_id}).json()
        assert rep["overall_recovery_status"] == "PASS"
        assert rep["records_recovered"] == 25

        # 6. Corrupt backup artifact in S3 -> SHA-256 verification fails safely
        assert client.post("/api/demo/corrupt-backup", json={"backup_id": backup_id}).status_code == 200
        assert client.post(f"/api/backups/{backup_id}/verify").json()["status"] == "FAIL"
    finally:
        main_mod.get_container = orig_get_container
