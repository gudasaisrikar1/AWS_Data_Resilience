"""Module 5: Controlled Restore Engine targeting isolated test collections."""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass
from typing import Any

from app.adapters.database.base import DatabaseAdapter
from app.adapters.storage.base import StorageAdapter
from app.core.exceptions import DuplicateRecordError, ResilienceError
from app.models.schemas import BackupMetadata, ChecksumVerifyResult
from app.services.audit_service import AuditService
from app.services.backup_service import BackupService
from app.services.checksum_service import ChecksumService
from app.utils.canonical_json import extract_record_id
from app.utils.time_utils import utc_now_iso

RESTORE_SESSIONS_COLLECTION = "resilience_restore_sessions"


@dataclass
class RestoreAttemptResult:
    """Intermediate outcome produced by RestoreService before/alongside validation."""

    backup: BackupMetadata
    checksum_result: ChecksumVerifyResult
    target_collection: str
    restore_started_at: str
    restore_completed_at: str
    restore_duration_seconds: float
    start_perf: float
    expected_records: list[dict[str, Any]]
    restored_count: int
    restore_status: str  # "SUCCESS" | "FAILED"
    error_message: str | None = None


class RestoreService:
    """Restores verified backups into isolated recovery/test collections only."""

    def __init__(
        self,
        db: DatabaseAdapter,
        storage: StorageAdapter,
        backup_service: BackupService,
        checksum_service: ChecksumService,
        audit: AuditService,
    ) -> None:
        self._db = db
        self._storage = storage
        self._backups = backup_service
        self._checksums = checksum_service
        self._audit = audit
        self._lock = threading.RLock()

    @staticmethod
    def get_target_collection_name(dataset_name: str) -> str:
        """Return isolated test collection name; production collection is never touched."""
        return f"restore_test_{dataset_name}"

    def _persist_session(self, result: RestoreAttemptResult) -> None:
        """Persist restore session metadata so guided Step 4 -> Step 5 survives reloads."""
        self._db.update_one(
            RESTORE_SESSIONS_COLLECTION,
            {"backup_id": result.backup.backup_id},
            {
                "backup_id": result.backup.backup_id,
                "dataset": result.backup.dataset,
                "target_collection": result.target_collection,
                "restore_started_at": result.restore_started_at,
                "restore_completed_at": result.restore_completed_at,
                "restore_duration_seconds": result.restore_duration_seconds,
                "checksum_status": result.checksum_result.status,
                "checksum_details": result.checksum_result.details,
                "restored_count": result.restored_count,
                "restore_status": result.restore_status,
                "error_message": result.error_message,
            },
            upsert=True,
        )

    def get_persisted_session(self, backup_id: str) -> dict[str, Any] | None:
        """Fetch a persisted Step 4 restore session."""
        return self._db.find_one(RESTORE_SESSIONS_COLLECTION, {"backup_id": backup_id})

    def restore_backup(self, backup_id: str) -> RestoreAttemptResult:
        """Verify checksum and restore snapshot records into an isolated test table."""
        with self._lock:
            backup = self._backups.get_backup(backup_id)
            target_collection = self.get_target_collection_name(backup.dataset)
            restore_started_at = utc_now_iso()
            start_perf = time.perf_counter()

            if backup.status == "FAILED":
                completed_at = utc_now_iso()
                elapsed = round(time.perf_counter() - start_perf, 6)
                msg = (
                    f"Cannot restore backup {backup_id}: original backup failed "
                    f"({backup.error_message or 'no valid snapshot'})."
                )
                failed_chk = ChecksumVerifyResult(
                    backup_id=backup_id,
                    dataset=backup.dataset,
                    expected_checksum=backup.checksum,
                    actual_checksum="NO_SNAPSHOT",
                    status="FAIL",
                    checked_at=completed_at,
                    details=msg,
                )
                self._audit.record_event(
                    event_type="RESTORE_FAILED",
                    severity="ERROR",
                    dataset=backup.dataset,
                    backup_id=backup_id,
                    message=msg,
                    details={"target_collection": target_collection},
                )
                res = RestoreAttemptResult(
                    backup=backup,
                    checksum_result=failed_chk,
                    target_collection=target_collection,
                    restore_started_at=restore_started_at,
                    restore_completed_at=completed_at,
                    restore_duration_seconds=elapsed,
                    start_perf=start_perf,
                    expected_records=[],
                    restored_count=0,
                    restore_status="FAILED",
                    error_message=msg,
                )
                self._persist_session(res)
                return res

            # Step 1: Verify artifact existence and SHA-256 checksum before restoring
            checksum_result = self._checksums.verify_backup(backup_id)
            if checksum_result.status != "PASS":
                completed_at = utc_now_iso()
                elapsed = round(time.perf_counter() - start_perf, 6)
                msg = f"Restore aborted: {checksum_result.details}"
                self._audit.record_event(
                    event_type="RESTORE_FAILED",
                    severity="ERROR",
                    dataset=backup.dataset,
                    backup_id=backup_id,
                    message=msg,
                    details={"target_collection": target_collection},
                )
                res = RestoreAttemptResult(
                    backup=backup,
                    checksum_result=checksum_result,
                    target_collection=target_collection,
                    restore_started_at=restore_started_at,
                    restore_completed_at=completed_at,
                    restore_duration_seconds=elapsed,
                    start_perf=start_perf,
                    expected_records=[],
                    restored_count=0,
                    restore_status="FAILED",
                    error_message=msg,
                )
                self._persist_session(res)
                return res

            # Step 2: Read snapshot payload, validate envelope, and check duplicate IDs
            try:
                payload = self._backups.read_backup_payload(backup_id, verify_envelope=True)
                expected_records = list(payload.get("records", []))

                seen_ids: set[str] = set()
                for idx, rec in enumerate(expected_records):
                    rec_id = extract_record_id(rec, fallback_index=idx)
                    if rec_id in seen_ids:
                        raise DuplicateRecordError(
                            f"Duplicate record ID '{rec_id}' found inside backup payload."
                        )
                    seen_ids.add(rec_id)

                # Step 3: Reset isolated test collection so restores are repeatable
                self._db.drop_test_collection(target_collection)

                # Step 4: Insert restored records into isolated test collection
                restored_count = self._db.insert_many(target_collection, expected_records)
                completed_at = utc_now_iso()
                elapsed = round(time.perf_counter() - start_perf, 6)

                self._audit.record_event(
                    event_type="RESTORE_EXECUTED",
                    severity="INFO",
                    dataset=backup.dataset,
                    backup_id=backup_id,
                    message=(
                        f"Restored {restored_count} records from {backup_id} into "
                        f"'{target_collection}' in {elapsed:.4f}s."
                    ),
                    details={
                        "target_collection": target_collection,
                        "restored_count": restored_count,
                        "restore_duration_seconds": elapsed,
                    },
                )
                res = RestoreAttemptResult(
                    backup=backup,
                    checksum_result=checksum_result,
                    target_collection=target_collection,
                    restore_started_at=restore_started_at,
                    restore_completed_at=completed_at,
                    restore_duration_seconds=elapsed,
                    start_perf=start_perf,
                    expected_records=expected_records,
                    restored_count=restored_count,
                    restore_status="SUCCESS",
                )
                self._persist_session(res)
                return res

            except (ResilienceError, Exception) as exc:
                completed_at = utc_now_iso()
                elapsed = round(time.perf_counter() - start_perf, 6)
                msg = f"Restore failed for {backup_id}: {exc}"
                self._audit.record_event(
                    event_type="RESTORE_FAILED",
                    severity="ERROR",
                    dataset=backup.dataset,
                    backup_id=backup_id,
                    message=msg,
                    details={"target_collection": target_collection, "error": str(exc)},
                )
                res = RestoreAttemptResult(
                    backup=backup,
                    checksum_result=checksum_result,
                    target_collection=target_collection,
                    restore_started_at=restore_started_at,
                    restore_completed_at=completed_at,
                    restore_duration_seconds=elapsed,
                    start_perf=start_perf,
                    expected_records=[],
                    restored_count=0,
                    restore_status="FAILED",
                    error_message=msg,
                )
                self._persist_session(res)
                return res
