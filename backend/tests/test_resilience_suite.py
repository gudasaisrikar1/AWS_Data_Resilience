"""Comprehensive local verification suite covering all 12 required scenarios and FastAPI routes."""

from __future__ import annotations

import json
import sys
import uuid
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pymongo import MongoClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.adapters.database.mongo_adapter import MongoDatabaseAdapter
from app.adapters.storage.local_adapter import LocalStorageAdapter
from app.api.routes import router
from app.container import AppContainer, get_container
from app.core.config import Settings
from app.core.exceptions import DatabaseConnectionError
from app.models.schemas import DatasetCreateRequest, DatasetPolicyUpdateRequest
from app.services.checksum_service import BACKUPS_COLLECTION
from app.utils.time_utils import utc_now
from fastapi import FastAPI


@pytest.fixture()
def isolated_container(tmp_path: Path):
    """Create an isolated MongoDB test database + temporary local backup/report dirs."""
    test_db_name = f"data_resilience_test_{uuid.uuid4().hex[:8]}"
    settings = Settings(
        app_mode="LOCAL",
        mongo_uri="mongodb://localhost:27017",
        mongo_db_name=test_db_name,
        backup_dir=tmp_path / "backups",
        reports_dir=tmp_path / "reports",
        local_data_dir=tmp_path / "local_data",
        log_dir=tmp_path / "logs",
        default_retention_days=30,
        chunk_size_bytes=1024,  # small chunk size to exercise multi-chunk SHA-256 hashing
    )
    settings.ensure_local_directories()

    db = MongoDatabaseAdapter(mongo_uri=settings.mongo_uri, db_name=test_db_name)
    db.ping()
    db.ensure_indexes()
    storage = LocalStorageAdapter(base_dir=settings.backup_dir)
    container = AppContainer(settings=settings, db=db, storage=storage)

    yield container

    db.close()
    cleanup_client: MongoClient[dict[str, Any]] = MongoClient(settings.mongo_uri)
    cleanup_client.drop_database(test_db_name)
    cleanup_client.close()


def _create_sample_dataset(container: AppContainer, name: str = "customers", seed_count: int = 5):
    return container.datasets.create_dataset(
        DatasetCreateRequest(
            dataset_name=name,
            description="Test dataset",
            classification="Critical",
            backup_frequency="hourly",
            retention_days=30,
            seed_count=seed_count,
        )
    )


def test_01_successful_backup_and_non_overwriting_versions(isolated_container: AppContainer):
    _create_sample_dataset(isolated_container, "customers", seed_count=4)

    v1 = isolated_container.backups.create_backup("customers")
    assert v1.status == "SUCCESS"
    assert v1.version == 1
    assert v1.record_count == 4
    assert v1.checksum_status == "VERIFIED"
    assert len(v1.checksum) == 64
    assert isolated_container.storage.exists(v1.storage_key)

    # Add 2 more records and create v2; v1 must remain intact
    isolated_container.datasets.seed_records("customers", 2)
    v2 = isolated_container.backups.create_backup("customers")
    assert v2.version == 2
    assert v2.record_count == 6
    assert v2.backup_id != v1.backup_id
    assert isolated_container.storage.exists(v1.storage_key)
    assert isolated_container.storage.exists(v2.storage_key)


def test_02_empty_dataset_backup(isolated_container: AppContainer):
    _create_sample_dataset(isolated_container, "empty_logs", seed_count=0)

    bkp = isolated_container.backups.create_backup("empty_logs")
    assert bkp.status == "EMPTY"
    assert bkp.record_count == 0
    assert bkp.checksum_status == "VERIFIED"

    report = isolated_container.reporting.run_full_recovery_test(bkp.backup_id)
    assert report.overall_recovery_status == "PASS"
    assert report.records_expected == 0
    assert report.records_recovered == 0


def test_03_and_04_backup_modification_and_checksum_mismatch(isolated_container: AppContainer):
    _create_sample_dataset(isolated_container, "customers", seed_count=3)
    bkp = isolated_container.backups.create_backup("customers")

    # Tamper directly with the stored backup file
    target_path = Path(isolated_container.storage.get_location(bkp.storage_key))
    raw_text = target_path.read_text(encoding="utf-8")
    target_path.write_text(raw_text + "\n ", encoding="utf-8")

    verify = isolated_container.checksums.verify_backup(bkp.backup_id)
    assert verify.status == "FAIL"
    assert verify.expected_checksum == bkp.checksum
    assert verify.actual_checksum != bkp.checksum

    # Restore must abort safely on checksum mismatch
    report = isolated_container.reporting.run_full_recovery_test(bkp.backup_id)
    assert report.checksum_status == "FAIL"
    assert report.restore_status == "FAILED"
    assert report.validation_status == "SKIPPED"
    assert report.overall_recovery_status == "FAIL"


def test_05_successful_restoration_isolated_from_production(isolated_container: AppContainer):
    _create_sample_dataset(isolated_container, "customers", seed_count=5)
    bkp = isolated_container.backups.create_backup("customers")

    # Modify production dataset AFTER backup to verify restore never overwrites production
    isolated_container.datasets.seed_records("customers", 3)
    assert isolated_container.db.count_records("customers") == 8

    report = isolated_container.reporting.run_full_recovery_test(bkp.backup_id)
    assert report.target_location == "restore_test_customers"
    assert report.checksum_status == "PASS"
    assert report.restore_status == "SUCCESS"
    assert report.validation_status == "PASS"
    assert report.overall_recovery_status == "PASS"
    assert report.records_expected == 5
    assert report.records_recovered == 5
    # Production collection remains untouched
    assert isolated_container.db.count_records("customers") == 8
    assert isolated_container.db.count_records("restore_test_customers") == 5


def test_06_validation_detects_missing_and_additional_records(isolated_container: AppContainer):
    expected = [
        {"_id": "R1", "name": "Alice", "tier": "Pro"},
        {"_id": "R2", "name": "Bob", "tier": "Starter"},
    ]
    # Different key order in restored should NOT trigger mismatch if values match,
    # while missing R2 and extra R3 MUST be detected.
    restored = [
        {"tier": "Pro", "name": "Alice", "_id": "R1"},
        {"_id": "R3", "name": "Charlie", "tier": "Enterprise"},
    ]
    diff = isolated_container.validation.compare_records(expected, restored)
    assert diff.validation_status == "FAIL"
    assert diff.missing_record_ids == ["R2"]
    assert diff.additional_record_ids == ["R3"]
    assert diff.modified_record_ids == []


def test_07_validation_detects_modified_records_and_canonical_json(isolated_container: AppContainer):
    expected = [
        {"_id": "R1", "name": "Alice", "balance": 100},
        {"_id": "R2", "name": "Bob", "balance": 200},
    ]
    # R1 has reordered keys (identical data); R2 has modified balance
    restored = [
        {"balance": 100, "name": "Alice", "_id": "R1"},
        {"_id": "R2", "name": "Bob", "balance": 999},
    ]
    diff = isolated_container.validation.compare_records(expected, restored)
    assert diff.validation_status == "FAIL"
    assert diff.missing_record_ids == []
    assert diff.additional_record_ids == []
    assert diff.modified_record_ids == ["R2"]
    assert diff.modified_details[0]["changes"][0]["field"] == "balance"


def test_08_duplicate_records_handled_safely(isolated_container: AppContainer):
    _create_sample_dataset(isolated_container, "orders", seed_count=2)
    bkp = isolated_container.backups.create_backup("orders")

    # Inject duplicate logical ID into backup and update header/checksum so duplicate check fires
    payload = isolated_container.backups.read_backup_payload(bkp.backup_id)
    payload["records"].append(dict(payload["records"][0]))
    payload["record_count"] = len(payload["records"])
    encoded = json.dumps(payload, indent=2).encode("utf-8")
    isolated_container.storage.save_bytes(bkp.storage_key, encoded)
    new_hash = isolated_container.checksums.compute_sha256_for_key(bkp.storage_key)
    isolated_container.db.update_one(
        BACKUPS_COLLECTION,
        {"backup_id": bkp.backup_id},
        {"checksum": new_hash},
    )

    report = isolated_container.reporting.run_full_recovery_test(bkp.backup_id)
    assert report.restore_status == "FAILED"
    assert report.overall_recovery_status == "FAIL"
    assert "Duplicate record ID" in (report.error_message or "")


def test_09_failed_restore_on_missing_file_or_db_error(isolated_container: AppContainer, monkeypatch):
    _create_sample_dataset(isolated_container, "orders", seed_count=3)
    bkp = isolated_container.backups.create_backup("orders")

    # Case A: missing backup file
    isolated_container.storage.delete(bkp.storage_key)
    report_missing = isolated_container.reporting.run_full_recovery_test(bkp.backup_id)
    assert report_missing.restore_status == "FAILED"
    assert report_missing.overall_recovery_status == "FAIL"

    # Case B: DB write failure during restore
    bkp2 = isolated_container.backups.create_backup("orders")

    def _boom(*_args, **_kwargs):
        raise DatabaseConnectionError("Simulated MongoDB outage")

    monkeypatch.setattr(isolated_container.db, "insert_many", _boom)
    report_db_err = isolated_container.reporting.run_full_recovery_test(bkp2.backup_id)
    assert report_db_err.restore_status == "FAILED"
    assert "Simulated MongoDB outage" in (report_db_err.error_message or "")


def test_10_rto_measurement_and_report_export(isolated_container: AppContainer):
    _create_sample_dataset(isolated_container, "transactions", seed_count=15)
    bkp = isolated_container.backups.create_backup("transactions")

    report = isolated_container.reporting.run_full_recovery_test(bkp.backup_id)
    assert report.restore_duration_seconds >= 0.0
    assert report.total_rto_seconds >= report.restore_duration_seconds
    assert report.backup_age_seconds >= 0.0
    assert "Snapshot age:" in report.estimated_rpo_window
    assert (isolated_container.settings.reports_dir / f"{report.report_id}.json").is_file()

    csv_text = isolated_container.reporting.export_reports_csv([report])
    assert report.report_id in csv_text
    assert "total_rto_seconds" in csv_text


def test_11_retention_expiry_protects_latest_valid_backup(isolated_container: AppContainer):
    _create_sample_dataset(isolated_container, "customers", seed_count=2)
    bkp1 = isolated_container.backups.create_backup("customers")
    bkp2 = isolated_container.backups.create_backup("customers")

    # Simulate both backups having expired retention timestamps
    past_iso = (utc_now() - timedelta(days=5)).isoformat()
    for bid in (bkp1.backup_id, bkp2.backup_id):
        isolated_container.db.update_one(
            BACKUPS_COLLECTION,
            {"backup_id": bid},
            {"retention_expires_at": past_iso},
        )

    evaluations = {e["backup_id"]: e for e in isolated_container.retention.evaluate_retention()}
    assert evaluations[bkp1.backup_id]["eligible_for_deletion"] is True
    assert evaluations[bkp2.backup_id]["eligible_for_deletion"] is False
    assert evaluations[bkp2.backup_id]["is_latest_valid"] is True

    purge_result = isolated_container.retention.purge_expired_backups()
    assert purge_result["deleted_backup_ids"] == [bkp1.backup_id]
    assert bkp2.backup_id in purge_result["skipped_protected"]
    assert isolated_container.storage.exists(bkp2.storage_key)
    assert not isolated_container.storage.exists(bkp1.storage_key)


def test_12_scheduler_execution_uses_backup_engine(isolated_container: AppContainer):
    _create_sample_dataset(isolated_container, "customers", seed_count=3)
    isolated_container.datasets.create_dataset(
        DatasetCreateRequest(
            dataset_name="manual_only",
            classification="Low",
            backup_frequency="manual",
            retention_days=7,
            seed_count=2,
        )
    )

    # Initial pass: 'customers' (hourly, never backed up) is due; 'manual_only' is skipped
    summary = isolated_container.scheduler.run_due_backups()
    assert summary["triggered_count"] == 1
    assert summary["triggered"][0]["dataset"] == "customers"
    assert "manual_only" in summary["skipped"]

    # Immediate second pass: 'customers' is not due yet
    summary2 = isolated_container.scheduler.run_due_backups()
    assert summary2["triggered_count"] == 0

    # Policy update to 1-minute interval and backdated last_backup_at triggers scheduled run
    isolated_container.datasets.update_policy(
        "customers",
        DatasetPolicyUpdateRequest(schedule_interval_minutes=1),
    )
    old_ts = (utc_now() - timedelta(minutes=10)).isoformat()
    isolated_container.db.update_one(
        "resilience_datasets",
        {"dataset_name": "customers"},
        {"last_backup_at": old_ts},
    )
    summary3 = isolated_container.scheduler.run_due_backups()
    assert summary3["triggered_count"] == 1


def test_13_fastapi_end_to_end_api_workflow(isolated_container: AppContainer):
    test_app = FastAPI()
    test_app.include_router(router)
    test_app.dependency_overrides[get_container] = lambda: isolated_container

    client = TestClient(test_app)

    assert client.get("/api/health").json()["status"] == "healthy"
    assert client.get("/api/config").json()["secrets_exposed"] is False

    create_resp = client.post(
        "/api/datasets",
        json={
            "dataset_name": "customers",
            "classification": "Critical",
            "backup_frequency": "hourly",
            "retention_days": 30,
            "seed_count": 4,
        },
    )
    assert create_resp.status_code == 201

    bkp_resp = client.post("/api/backups", json={"dataset_name": "customers"})
    assert bkp_resp.status_code == 201
    backup_id = bkp_resp.json()["backup_id"]

    # Guided recovery steps 3 -> 4 -> 5/6
    assert client.post("/api/recovery/verify-checksum", json={"backup_id": backup_id}).json()["status"] == "PASS"
    restore_json = client.post("/api/recovery/restore", json={"backup_id": backup_id}).json()
    assert restore_json["restore_status"] == "SUCCESS"
    report_json = client.post("/api/recovery/validate", json={"backup_id": backup_id}).json()
    assert report_json["overall_recovery_status"] == "PASS"

    csv_export = client.get("/api/reports/export?format=csv")
    assert csv_export.status_code == 200
    assert backup_id in csv_export.text
    assert client.get("/api/overview").json()["total_backups"] == 1


def test_14_envelope_mismatch_and_autogenerated_id_consistency(isolated_container: AppContainer):
    # Case A: expected records without _id vs MongoDB restored records with auto-generated _id
    diff = isolated_container.validation.compare_records(
        [{"customer_id": "C1", "name": "Aarav"}],
        [{"_id": "676f1234abcd", "name": "Aarav", "customer_id": "C1"}],
    )
    assert diff.validation_status == "PASS"

    # Case B: snapshot JSON envelope mismatch (tampered record_count header with matching hash)
    _create_sample_dataset(isolated_container, "customers", seed_count=2)
    bkp = isolated_container.backups.create_backup("customers")
    payload = isolated_container.backups.read_backup_payload(bkp.backup_id)
    payload["record_count"] = 999
    encoded = json.dumps(payload, indent=2).encode("utf-8")
    isolated_container.storage.save_bytes(bkp.storage_key, encoded)
    new_hash = isolated_container.checksums.compute_sha256_for_key(bkp.storage_key)
    isolated_container.db.update_one(
        BACKUPS_COLLECTION,
        {"backup_id": bkp.backup_id},
        {"checksum": new_hash},
    )

    rep = isolated_container.reporting.run_full_recovery_test(bkp.backup_id)
    assert rep.restore_status == "FAILED"
    assert "envelope" in (rep.error_message or "").lower() or "mismatch" in (rep.error_message or "").lower()


def test_15_persisted_guided_restore_and_sandbox_drill_endpoints(isolated_container: AppContainer):
    test_app = FastAPI()
    test_app.include_router(router)
    test_app.dependency_overrides[get_container] = lambda: isolated_container
    client = TestClient(test_app)

    client.post(
        "/api/datasets",
        json={"dataset_name": "orders", "classification": "Critical", "seed_count": 3},
    )
    backup_id = client.post("/api/backups", json={"dataset_name": "orders"}).json()["backup_id"]

    # Step 4 restore, then simulate clearing in-memory pending_restores (as on reload)
    assert client.post("/api/recovery/restore", json={"backup_id": backup_id}).json()["restore_status"] == "SUCCESS"
    isolated_container.pending_restores.clear()

    # Step 5 still succeeds via persisted session
    val_report = client.post("/api/recovery/validate", json={"backup_id": backup_id}).json()
    assert val_report["overall_recovery_status"] == "PASS"

    # Sandbox drift ONLY on isolated test table -> re-validate catches modification!
    drift_resp = client.post(
        "/api/sandbox/drift-test-table",
        json={"dataset_name": "orders", "mode": "modify_one"},
    )
    assert drift_resp.status_code == 200
    reval = client.post("/api/recovery/validate", json={"backup_id": backup_id}).json()
    assert reval["validation_status"] == "FAIL"
    assert reval["mismatched_records"] == 1

    # Sandbox corruption triggers SHA-256 FAIL
    assert client.post("/api/sandbox/corrupt-backup", json={"backup_id": backup_id}).status_code == 200
    assert client.post("/api/backups/" + backup_id + "/verify").json()["status"] == "FAIL"

    # Sandbox endpoints must return 403 outside LOCAL mode
    isolated_container.settings.app_mode = "AWS"
    assert client.post("/api/sandbox/corrupt-backup", json={"backup_id": backup_id}).status_code == 403
    assert client.post("/api/sandbox/drift-test-table", json={"dataset_name": "orders"}).status_code == 403
