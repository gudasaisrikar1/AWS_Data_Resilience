"""REST API endpoints for the Data Resilience & Recovery Verification Plane."""

from __future__ import annotations

import json
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field

from app.container import AppContainer, get_container
from app.core.exceptions import (
    BackupNotFoundError,
    DatasetNotFoundError,
    DuplicateRecordError,
    ResilienceError,
)
from app.models.schemas import (
    DatasetCreateRequest,
    DatasetPolicyUpdateRequest,
    DatasetSeedRequest,
)
from app.utils.time_utils import utc_now_iso

router = APIRouter(prefix="/api")


class BackupTriggerRequest(BaseModel):
    dataset_name: str


class BackupSelectRequest(BaseModel):
    backup_id: str


class SchedulerConfigRequest(BaseModel):
    enabled: bool | None = None
    tick_interval_seconds: int | None = Field(default=None, ge=5, le=86400)


class RetentionPurgeRequest(BaseModel):
    backup_ids: list[str] | None = None
    dry_run: bool = False


class SandboxDriftRequest(BaseModel):
    dataset_name: str
    mode: Literal["delete_one", "modify_one"] = "modify_one"


class DemoLoadRequest(BaseModel):
    dataset_name: str = "customers"


class DemoDisasterRequest(BaseModel):
    dataset_name: str = "customers"
    mode: Literal["delete_rows", "corrupt_rows"] = "delete_rows"
    count: int = Field(default=5, ge=1, le=25)


def _handle_domain_error(exc: Exception) -> HTTPException:
    if isinstance(exc, (DatasetNotFoundError, BackupNotFoundError)):
        return HTTPException(status_code=404, detail=str(exc))
    if isinstance(exc, DuplicateRecordError):
        return HTTPException(status_code=409, detail=str(exc))
    if isinstance(exc, ResilienceError):
        return HTTPException(status_code=400, detail=str(exc))
    return HTTPException(status_code=500, detail=str(exc))


@router.get("/health")
def get_health(container: AppContainer = Depends(get_container)) -> dict[str, Any]:
    """Return live database, storage, and scheduler health status."""
    db_ok = False
    db_error = None
    try:
        db_ok = container.db.ping()
    except Exception as exc:
        db_error = str(exc)

    scheduler_status = container.scheduler.get_status() if db_ok else None
    return {
        "status": "healthy" if db_ok else "degraded",
        "app_mode": container.settings.app_mode,
        "db_connected": db_ok,
        "db_error": db_error,
        "storage_ready": container.settings.backup_dir.exists()
        if container.settings.app_mode == "LOCAL"
        else bool(container.settings.s3_backup_bucket),
        "scheduler_enabled": scheduler_status.enabled if scheduler_status else False,
        "timestamp": utc_now_iso(),
    }


@router.get("/overview")
def get_overview(container: AppContainer = Depends(get_container)) -> dict[str, Any]:
    """Compute real overview metrics from datasets, backups, recovery reports, and logs."""
    datasets = container.datasets.list_datasets()
    backups = container.backups.list_backups()
    reports = container.reporting.list_reports()
    events = container.audit.list_events(limit=12)
    retention_items = container.retention.evaluate_retention()
    scheduler_status = container.scheduler.get_status()

    successful = [b for b in backups if b.status in ("SUCCESS", "EMPTY")]
    failed = [b for b in backups if b.status == "FAILED"]
    checksum_failures = [b for b in backups if b.checksum_status == "MISMATCH"]
    total_storage_bytes = sum(b.file_size_bytes for b in backups)

    latest_report_by_ds = {}
    for rep in reports:
        if rep.dataset not in latest_report_by_ds:
            latest_report_by_ds[rep.dataset] = rep

    datasets_health = []
    for ds in datasets:
        ds_backups = [b for b in backups if b.dataset == ds.dataset_name]
        rep = latest_report_by_ds.get(ds.dataset_name)
        datasets_health.append(
            {
                "dataset_name": ds.dataset_name,
                "classification": ds.classification,
                "record_count": ds.record_count,
                "backup_frequency": ds.backup_frequency,
                "retention_days": ds.retention_days,
                "backup_count": len(ds_backups),
                "last_backup_at": ds.last_backup_at,
                "last_backup_id": ds.last_backup_id,
                "last_backup_status": ds.last_backup_status,
                "latest_recovery_status": rep.overall_recovery_status if rep else "UNTESTED",
                "latest_rto_seconds": rep.total_rto_seconds if rep else None,
            }
        )

    last_success = successful[0].model_dump() if successful else None
    latest_report = reports[0].model_dump(exclude={"validation_diff"}) if reports else None

    return {
        "total_datasets": len(datasets),
        "total_backups": len(backups),
        "successful_backups": len(successful),
        "failed_backups": len(failed),
        "checksum_failures": len(checksum_failures),
        "last_successful_backup": last_success,
        "total_backup_storage_bytes": total_storage_bytes,
        "latest_recovery_report": latest_report,
        "recent_reports": [r.model_dump(exclude={"validation_diff"}) for r in reports[:8]],
        "datasets_health": datasets_health,
        "retention_eligible_count": sum(
            1 for r in retention_items if r["eligible_for_deletion"]
        ),
        "scheduler_enabled": scheduler_status.enabled,
        "recent_events": [e.model_dump() for e in events],
    }


@router.get("/datasets")
def list_datasets(container: AppContainer = Depends(get_container)) -> list[dict[str, Any]]:
    """List all registered datasets and their policies."""
    return [d.model_dump() for d in container.datasets.list_datasets()]


@router.post("/datasets", status_code=201)
def create_dataset(
    payload: DatasetCreateRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Register a new dataset and optionally seed synthetic records."""
    try:
        return container.datasets.create_dataset(payload).model_dump()
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.get("/datasets/{dataset_name}")
def get_dataset_details(
    dataset_name: str,
    limit: int = Query(default=50, ge=1, le=500),
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Return dataset metadata plus sample records."""
    try:
        meta = container.datasets.get_dataset(dataset_name)
        records = container.datasets.get_records(dataset_name)[:limit]
        return {"metadata": meta.model_dump(), "records": records}
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.put("/datasets/{dataset_name}/policy")
def update_dataset_policy(
    dataset_name: str,
    payload: DatasetPolicyUpdateRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Update classification, backup frequency, or retention days for a dataset."""
    try:
        return container.datasets.update_policy(dataset_name, payload).model_dump()
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.post("/datasets/{dataset_name}/seed")
def seed_dataset_records(
    dataset_name: str,
    payload: DatasetSeedRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Populate additional synthetic records into a dataset."""
    try:
        return container.datasets.seed_records(dataset_name, payload.count)
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.get("/backups")
def list_backups(
    dataset: str | None = None,
    container: AppContainer = Depends(get_container),
) -> list[dict[str, Any]]:
    """List versioned backups, newest first."""
    return [b.model_dump() for b in container.backups.list_backups(dataset_name=dataset)]


@router.post("/backups", status_code=201)
def create_backup(
    payload: BackupTriggerRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Execute an immediate manual backup for the selected dataset."""
    try:
        return container.backups.create_backup(
            payload.dataset_name, trigger_type="manual"
        ).model_dump()
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.get("/backups/{backup_id}")
def get_backup_details(
    backup_id: str,
    preview_limit: int = Query(default=25, ge=1, le=200),
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Return backup metadata and a preview of stored snapshot records."""
    try:
        meta = container.backups.get_backup(backup_id)
        records_preview: list[dict[str, Any]] = []
        file_error = None
        try:
            payload = container.backups.read_backup_payload(backup_id)
            records_preview = list(payload.get("records", []))[:preview_limit]
        except Exception as exc:
            file_error = str(exc)
        return {
            "metadata": meta.model_dump(),
            "records_preview": records_preview,
            "file_error": file_error,
        }
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.post("/backups/{backup_id}/verify")
def verify_backup_checksum(
    backup_id: str,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Recalculate SHA-256 checksum and report PASS or FAIL."""
    try:
        return container.checksums.verify_backup(backup_id).model_dump()
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.post("/recovery/verify-checksum")
def guided_verify_checksum(
    payload: BackupSelectRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Guided Recovery Step 3: Verify SHA-256 checksum prior to restore."""
    try:
        return container.checksums.verify_backup(payload.backup_id).model_dump()
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.post("/recovery/restore")
def guided_restore(
    payload: BackupSelectRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Guided Recovery Step 4: Restore backup into isolated test collection."""
    try:
        attempt = container.restore.restore_backup(payload.backup_id)
        container.pending_restores[payload.backup_id] = attempt
        return {
            "backup_id": attempt.backup.backup_id,
            "dataset": attempt.backup.dataset,
            "target_location": attempt.target_collection,
            "checksum_status": attempt.checksum_result.status,
            "restore_status": attempt.restore_status,
            "records_restored": attempt.restored_count,
            "restore_started_at": attempt.restore_started_at,
            "restore_completed_at": attempt.restore_completed_at,
            "restore_duration_seconds": attempt.restore_duration_seconds,
            "error_message": attempt.error_message,
        }
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.post("/recovery/validate")
def guided_validate(
    payload: BackupSelectRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Guided Recovery Steps 5 & 6: Validate restored data and compute full RTO report."""
    try:
        attempt = container.pending_restores.get(payload.backup_id)
        report = container.reporting.complete_or_revalidate(
            payload.backup_id,
            in_memory_attempt=attempt,
        )
        return report.model_dump()
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.get("/recovery/test-table/{dataset_name}")
def inspect_isolated_test_table(
    dataset_name: str,
    limit: int = Query(default=30, ge=1, le=200),
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Inspect records currently residing in the isolated restore_test_<dataset> collection."""
    try:
        container.datasets.get_dataset(dataset_name)
        target_collection = container.restore.get_target_collection_name(dataset_name)
        total = container.db.count_records(target_collection)
        records = container.db.get_all_records(target_collection)[:limit]
        return {
            "dataset": dataset_name,
            "target_collection": target_collection,
            "record_count": total,
            "records": records,
        }
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.post("/recovery/run")
def run_full_recovery(
    payload: BackupSelectRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Execute end-to-end checksum check, isolated restore, validation, and RTO report."""
    try:
        return container.reporting.run_full_recovery_test(payload.backup_id).model_dump()
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.get("/reports")
def list_recovery_reports(
    dataset: str | None = None,
    container: AppContainer = Depends(get_container),
) -> list[dict[str, Any]]:
    """List measured recovery validation & RTO reports."""
    return [r.model_dump() for r in container.reporting.list_reports(dataset_name=dataset)]


@router.get("/reports/export")
def export_all_reports(
    format: Literal["json", "csv"] = Query(default="json"),
    dataset: str | None = None,
    container: AppContainer = Depends(get_container),
) -> Response:
    """Download all recovery reports in JSON or CSV format."""
    reports = container.reporting.list_reports(dataset_name=dataset)
    if format == "csv":
        csv_data = container.reporting.export_reports_csv(reports)
        return Response(
            content=csv_data,
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="recovery_reports.csv"'},
        )
    json_data = json.dumps([r.model_dump() for r in reports], indent=2, default=str)
    return Response(
        content=json_data,
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="recovery_reports.json"'},
    )


@router.get("/reports/{report_id}")
def get_recovery_report(
    report_id: str,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Fetch a single recovery report by ID."""
    try:
        return container.reporting.get_report(report_id).model_dump()
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.get("/reports/{report_id}/export")
def export_single_report(
    report_id: str,
    format: Literal["json", "csv"] = Query(default="json"),
    container: AppContainer = Depends(get_container),
) -> Response:
    """Download a single recovery report in JSON or CSV format."""
    try:
        report = container.reporting.get_report(report_id)
    except Exception as exc:
        raise _handle_domain_error(exc) from exc

    if format == "csv":
        csv_data = container.reporting.export_reports_csv([report])
        return Response(
            content=csv_data,
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{report_id}.csv"'},
        )
    json_data = json.dumps(report.model_dump(), indent=2, default=str)
    return Response(
        content=json_data,
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{report_id}.json"'},
    )


@router.get("/scheduler")
def get_scheduler_status(container: AppContainer = Depends(get_container)) -> dict[str, Any]:
    """Return local backup scheduler configuration, dataset schedule plan, and last run."""
    data = container.scheduler.get_status().model_dump()
    data["plan"] = container.scheduler.get_schedule_plan()
    return data


@router.put("/scheduler")
def configure_scheduler(
    payload: SchedulerConfigRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Enable/disable local background scheduler or adjust polling interval."""
    return container.scheduler.configure(
        enabled=payload.enabled,
        tick_interval_seconds=payload.tick_interval_seconds,
    ).model_dump()


@router.post("/scheduler/run-now")
def trigger_scheduler_now(
    force: bool = Query(default=False),
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Manually trigger one scheduler pass for due scheduled datasets."""
    return container.scheduler.run_due_backups(force_all_scheduled=force)


@router.get("/retention")
def evaluate_retention(container: AppContainer = Depends(get_container)) -> list[dict[str, Any]]:
    """List backups with expiration and latest-valid-backup protection status."""
    return container.retention.evaluate_retention()


@router.post("/retention/purge")
def purge_expired(
    payload: RetentionPurgeRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Safely delete expired backups while protecting each dataset's latest valid copy."""
    return container.retention.purge_expired_backups(
        backup_ids=payload.backup_ids,
        dry_run=payload.dry_run,
    )


@router.get("/audit")
def list_audit_events(
    dataset: str | None = None,
    event_type: str | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    container: AppContainer = Depends(get_container),
) -> list[dict[str, Any]]:
    """List operational audit events."""
    events = container.audit.list_events(
        dataset=dataset,
        event_type=event_type,
        limit=limit,
    )
    return [e.model_dump() for e in events]


@router.get("/config")
def get_safe_configuration(container: AppContainer = Depends(get_container)) -> dict[str, Any]:
    """Expose non-secret runtime configuration for the System Configuration page."""
    cfg = container.settings
    return {
        "app_mode": cfg.app_mode,
        "database_engine": "MongoDB Community Server (PyMongo)"
        if cfg.app_mode == "LOCAL"
        else "Amazon DynamoDB",
        "storage_engine": "Local Filesystem" if cfg.app_mode == "LOCAL" else "Amazon S3",
        "database_name": cfg.mongo_db_name
        if cfg.app_mode == "LOCAL"
        else f"{cfg.dynamodb_table_prefix}*",
        "backup_location": str(cfg.backup_dir)
        if cfg.app_mode == "LOCAL"
        else (cfg.s3_backup_bucket or "Not configured"),
        "reports_location": str(cfg.reports_dir),
        "default_retention_days": cfg.default_retention_days,
        "chunk_size_bytes": cfg.chunk_size_bytes,
        "aws_region": cfg.aws_region,
        "aws_profile": cfg.aws_profile or "IAM Role / Default Chain",
        "s3_backup_bucket": cfg.s3_backup_bucket or "Not configured",
        "cloudwatch_log_group": cfg.cloudwatch_log_group,
        "secrets_exposed": False,
    }


@router.post("/sandbox/corrupt-backup")
def sandbox_corrupt_backup(
    payload: BackupSelectRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """LOCAL-ONLY drill: tamper with 1 byte of a backup file to demonstrate SHA-256 detection."""
    if container.settings.app_mode != "LOCAL":
        raise HTTPException(
            status_code=403,
            detail="Fault simulation endpoints are disabled outside LOCAL mode.",
        )
    try:
        meta = container.backups.get_backup(payload.backup_id)
        if not container.storage.exists(meta.storage_key):
            raise HTTPException(status_code=404, detail="Backup file does not exist.")
        raw = container.storage.read_bytes(meta.storage_key)
        container.storage.save_bytes(meta.storage_key, raw + b" ")
        container.audit.record_event(
            event_type="SANDBOX_CORRUPTION_SIMULATED",
            severity="WARNING",
            dataset=meta.dataset,
            backup_id=meta.backup_id,
            message=f"Simulated bit-rot/tampering on local snapshot {meta.backup_id} for verification drill.",
        )
        return {
            "backup_id": meta.backup_id,
            "simulated": True,
            "message": f"Appended 1 trailing byte to {meta.backup_id}. Run Checksum Verify to detect corruption.",
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.post("/sandbox/drift-test-table")
def sandbox_drift_test_table(
    payload: SandboxDriftRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """LOCAL-ONLY drill: delete or modify 1 row in restore_test_<dataset> (never production)."""
    if container.settings.app_mode != "LOCAL":
        raise HTTPException(
            status_code=403,
            detail="Fault simulation endpoints are disabled outside LOCAL mode.",
        )
    try:
        container.datasets.get_dataset(payload.dataset_name)
        target = container.restore.get_target_collection_name(payload.dataset_name)
        rows = container.db.get_all_records(target)
        if not rows:
            raise HTTPException(
                status_code=400,
                detail=f"Isolated test table '{target}' is empty. Run Step 4 (Restore) first.",
            )

        sample = rows[0]
        record_filter = {"_id": sample["_id"]} if "_id" in sample else sample
        if payload.mode == "delete_one":
            container.db.delete_one(target, record_filter)
            detail = f"Deleted 1 record from isolated test table '{target}'."
        else:
            container.db.update_one(
                target,
                record_filter,
                {"__tampered_field": "SIMULATED_DRIFT_VALUE"},
            )
            detail = f"Modified 1 record in isolated test table '{target}'."

        container.audit.record_event(
            event_type="SANDBOX_DRIFT_SIMULATED",
            severity="WARNING",
            dataset=payload.dataset_name,
            message=detail,
        )
        return {"dataset": payload.dataset_name, "target_collection": target, "message": detail}
    except HTTPException:
        raise
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.post("/demo/load-hardcoded")
def demo_load_hardcoded(
    payload: DemoLoadRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Load the deterministic 25-row customers (or 15-row orders) demo dataset."""
    try:
        return container.demo.load_hardcoded_dataset(payload.dataset_name)
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.post("/demo/disaster")
def demo_simulate_disaster(
    payload: DemoDisasterRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Simulate accidental row deletion or data corruption on a synthetic demo dataset."""
    try:
        return container.demo.simulate_live_disaster(
            dataset_name=payload.dataset_name,
            mode=payload.mode,
            count=payload.count,
        )
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.post("/demo/compare-live")
def demo_compare_live(
    payload: BackupSelectRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Compare live synthetic dataset records against a saved clean backup snapshot."""
    try:
        return container.demo.compare_live_against_backup(payload.backup_id)
    except Exception as exc:
        raise _handle_domain_error(exc) from exc


@router.post("/demo/corrupt-backup")
def demo_corrupt_backup(
    payload: BackupSelectRequest,
    container: AppContainer = Depends(get_container),
) -> dict[str, Any]:
    """Simulate 1-byte corruption on a stored snapshot (Local or S3) for SHA-256 demo."""
    try:
        return container.demo.corrupt_backup_file_for_demo(payload.backup_id)
    except Exception as exc:
        raise _handle_domain_error(exc) from exc
