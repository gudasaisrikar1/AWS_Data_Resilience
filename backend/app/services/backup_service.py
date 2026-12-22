"""Modules 2 & 4: Backup Engine and Backup Metadata/Version Management."""

from __future__ import annotations

import json
import threading
import uuid
from typing import Any, Literal

from app.adapters.database.base import DatabaseAdapter
from app.adapters.storage.base import StorageAdapter
from app.core.exceptions import BackupNotFoundError, IntegrityError
from app.models.schemas import BackupMetadata
from app.services.audit_service import AuditService
from app.services.checksum_service import BACKUPS_COLLECTION, ChecksumService
from app.services.dataset_service import DATASETS_COLLECTION, DatasetService
from app.utils.time_utils import add_days_iso, utc_now_iso


class BackupService:
    """Automates versioned JSON backups, metadata tracking, and safe reads."""

    def __init__(
        self,
        db: DatabaseAdapter,
        storage: StorageAdapter,
        dataset_service: DatasetService,
        checksum_service: ChecksumService,
        audit: AuditService,
    ) -> None:
        self._db = db
        self._storage = storage
        self._datasets = dataset_service
        self._checksums = checksum_service
        self._audit = audit
        self._lock = threading.RLock()

    def _next_version_number(self, dataset_name: str) -> int:
        """Compute the next monotonically increasing version for a dataset."""
        existing = self._db.find(
            BACKUPS_COLLECTION,
            query={"dataset": dataset_name},
            sort_by="version",
            descending=True,
            limit=1,
        )
        if not existing:
            return 1
        return int(existing[0].get("version", 0)) + 1

    def create_backup(
        self,
        dataset_name: str,
        trigger_type: Literal["manual", "scheduled"] = "manual",
        idempotency_key: str | None = None,
    ) -> BackupMetadata:
        """Execute a versioned JSON backup without overwriting any previous snapshot."""
        with self._lock:
            if idempotency_key:
                recent = self._db.find(
                    BACKUPS_COLLECTION,
                    query={"dataset": dataset_name},
                    sort_by="version",
                    descending=True,
                    limit=10,
                )
                for row in recent:
                    if row.get("idempotency_key") == idempotency_key and row.get("status") != "FAILED":
                        return BackupMetadata(**{k: v for k, v in row.items() if k != "_id"})

            dataset = self._datasets.get_dataset(dataset_name)
            version = self._next_version_number(dataset_name)
            created_at = utc_now_iso()
            backup_id = f"BKP_{version:04d}_{uuid.uuid4().hex[:6].upper()}"
            storage_key = f"{dataset_name}/v{version:04d}_{backup_id}.json"
            retention_expires_at = add_days_iso(created_at, dataset.retention_days)
            file_written = False
            s3_version_id: str | None = None

            try:
                records = self._db.get_all_records(dataset_name)
                record_count = len(records)
                status: Literal["SUCCESS", "EMPTY", "FAILED"] = (
                    "EMPTY" if record_count == 0 else "SUCCESS"
                )

                snapshot_document = {
                    "backup_id": backup_id,
                    "dataset": dataset_name,
                    "version": version,
                    "created_at": created_at,
                    "record_count": record_count,
                    "format": "json",
                    "checksum_algorithm": "SHA256",
                    "status": status,
                    "records": records,
                }
                encoded = json.dumps(
                    snapshot_document,
                    indent=2,
                    ensure_ascii=False,
                    default=str,
                ).encode("utf-8")

                # Compute SHA-256 against exact snapshot bytes before uploading
                checksum = self._checksums.compute_sha256_bytes(encoded)
                upload_meta = self._storage.save_bytes_with_metadata(storage_key, encoded)
                file_written = True
                storage_location = str(upload_meta["location"])
                file_size_bytes = int(upload_meta.get("size_bytes") or len(encoded))
                s3_version_id = upload_meta.get("version_id")

                meta = BackupMetadata(
                    backup_id=backup_id,
                    dataset=dataset_name,
                    version=version,
                    created_at=created_at,
                    record_count=record_count,
                    file_size_bytes=file_size_bytes,
                    checksum=checksum,
                    storage_key=storage_key,
                    storage_location=storage_location,
                    s3_version_id=s3_version_id,
                    idempotency_key=idempotency_key,
                    status=status,
                    validation_status="PENDING",
                    checksum_status="VERIFIED",
                    retention_days=dataset.retention_days,
                    retention_expires_at=retention_expires_at,
                    trigger_type=trigger_type,
                )
                self._db.insert_one(BACKUPS_COLLECTION, meta.model_dump())
                self._db.update_one(
                    DATASETS_COLLECTION,
                    {"dataset_name": dataset_name},
                    {
                        "last_backup_at": created_at,
                        "last_backup_id": backup_id,
                        "last_backup_status": status,
                        "record_count": record_count,
                        "updated_at": created_at,
                    },
                )

                severity: Literal["INFO", "WARNING"] = (
                    "WARNING" if status == "EMPTY" else "INFO"
                )
                self._audit.record_event(
                    event_type="BACKUP_EXECUTED",
                    severity=severity,
                    dataset=dataset_name,
                    backup_id=backup_id,
                    message=(
                        f"Backup {backup_id} (v{version}) completed with status={status}, "
                        f"records={record_count}, size={file_size_bytes}B"
                    ),
                    details={
                        "version": version,
                        "record_count": record_count,
                        "trigger_type": trigger_type,
                        "checksum": checksum,
                        "s3_version_id": s3_version_id,
                    },
                )
                return meta

            except Exception as exc:
                if file_written:
                    try:
                        self._storage.delete(storage_key)
                    except Exception:
                        pass
                failed_meta = BackupMetadata(
                    backup_id=backup_id,
                    dataset=dataset_name,
                    version=version,
                    created_at=created_at,
                    record_count=0,
                    file_size_bytes=0,
                    checksum="",
                    storage_key=storage_key,
                    storage_location="",
                    s3_version_id=None,
                    idempotency_key=idempotency_key,
                    status="FAILED",
                    validation_status="PENDING",
                    checksum_status="UNCHECKED",
                    retention_days=dataset.retention_days,
                    retention_expires_at=retention_expires_at,
                    trigger_type=trigger_type,
                    error_message=str(exc),
                )
                try:
                    self._db.insert_one(BACKUPS_COLLECTION, failed_meta.model_dump())
                    self._db.update_one(
                        DATASETS_COLLECTION,
                        {"dataset_name": dataset_name},
                        {
                            "last_backup_at": created_at,
                            "last_backup_id": backup_id,
                            "last_backup_status": "FAILED",
                            "updated_at": created_at,
                        },
                    )
                    self._audit.record_event(
                        event_type="BACKUP_FAILED",
                        severity="ERROR",
                        dataset=dataset_name,
                        backup_id=backup_id,
                        message=f"Backup {backup_id} failed: {exc}",
                        details={"trigger_type": trigger_type, "error": str(exc)},
                    )
                except Exception:
                    pass
                return failed_meta

    def list_backups(self, dataset_name: str | None = None) -> list[BackupMetadata]:
        """List backup versions, newest first."""
        query = {"dataset": dataset_name} if dataset_name else {}
        docs = self._db.find(
            BACKUPS_COLLECTION,
            query=query,
            sort_by="created_at",
            descending=True,
        )
        return [BackupMetadata(**{k: v for k, v in doc.items() if k != "_id"}) for doc in docs]

    def get_backup(self, backup_id: str) -> BackupMetadata:
        """Retrieve metadata for a specific backup version."""
        doc = self._db.find_one(BACKUPS_COLLECTION, {"backup_id": backup_id})
        if doc is None:
            raise BackupNotFoundError(f"Backup '{backup_id}' not found.")
        return BackupMetadata(**{k: v for k, v in doc.items() if k != "_id"})

    def read_backup_payload(self, backup_id: str, verify_envelope: bool = False) -> dict[str, Any]:
        """Read and parse the stored JSON snapshot for a backup."""
        meta = self.get_backup(backup_id)
        raw_bytes = self._storage.read_bytes(meta.storage_key)
        payload = json.loads(raw_bytes.decode("utf-8"))
        if verify_envelope:
            records = payload.get("records")
            if not isinstance(records, list):
                raise IntegrityError(f"Backup {backup_id} has invalid 'records' structure.")
            if payload.get("backup_id") != meta.backup_id or payload.get("dataset") != meta.dataset:
                raise IntegrityError(
                    f"Backup {backup_id} envelope mismatch: metadata says "
                    f"({meta.backup_id}, {meta.dataset}), file says "
                    f"({payload.get('backup_id')}, {payload.get('dataset')})."
                )
            if payload.get("record_count") != len(records):
                raise IntegrityError(
                    f"Backup {backup_id} record_count mismatch: header={payload.get('record_count')}, "
                    f"actual={len(records)}."
                )
        return payload

    def update_validation_status(
        self,
        backup_id: str,
        validation_status: Literal["PENDING", "PASS", "FAIL"],
    ) -> None:
        """Update validation status on backup metadata after recovery testing."""
        self._db.update_one(
            BACKUPS_COLLECTION,
            {"backup_id": backup_id},
            {"validation_status": validation_status},
        )
