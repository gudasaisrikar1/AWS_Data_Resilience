"""Module 3: Snapshot Integrity service using chunked SHA-256 verification."""

from __future__ import annotations

import hashlib

from app.adapters.database.base import DatabaseAdapter
from app.adapters.storage.base import StorageAdapter
from app.core.exceptions import BackupNotFoundError, StorageError
from app.models.schemas import BackupMetadata, ChecksumVerifyResult
from app.services.audit_service import AuditService
from app.utils.time_utils import utc_now_iso

BACKUPS_COLLECTION = "resilience_backups"


class ChecksumService:
    """Computes and verifies SHA-256 fingerprints in fixed-size file chunks."""

    def __init__(
        self,
        db: DatabaseAdapter,
        storage: StorageAdapter,
        audit: AuditService,
        chunk_size: int = 65536,
    ) -> None:
        self._db = db
        self._storage = storage
        self._audit = audit
        self._chunk_size = chunk_size

    def compute_sha256_for_key(self, storage_key: str) -> str:
        """Stream a stored backup artifact in chunks and compute its SHA-256 hex digest."""
        digest = hashlib.sha256()
        for chunk in self._storage.read_chunks(storage_key, chunk_size=self._chunk_size):
            digest.update(chunk)
        return digest.hexdigest()

    @staticmethod
    def compute_sha256_bytes(payload: bytes) -> str:
        """Compute SHA-256 hex digest for an in-memory byte buffer."""
        return hashlib.sha256(payload).hexdigest()

    def verify_backup(self, backup_id: str) -> ChecksumVerifyResult:
        """Recalculate SHA-256 for a backup and compare against stored metadata."""
        doc = self._db.find_one(BACKUPS_COLLECTION, {"backup_id": backup_id})
        if doc is None:
            raise BackupNotFoundError(f"Backup '{backup_id}' not found.")

        meta = BackupMetadata(**{k: v for k, v in doc.items() if k != "_id"})
        checked_at = utc_now_iso()

        try:
            exists = self._storage.exists(meta.storage_key)
        except StorageError as exc:
            self._db.update_one(
                BACKUPS_COLLECTION,
                {"backup_id": backup_id},
                {"checksum_status": "MISMATCH"},
            )
            self._audit.record_event(
                event_type="CHECKSUM_FAILED",
                severity="ERROR",
                dataset=meta.dataset,
                backup_id=backup_id,
                message=f"Storage error verifying '{meta.storage_key}': {exc}",
            )
            return ChecksumVerifyResult(
                backup_id=backup_id,
                dataset=meta.dataset,
                expected_checksum=meta.checksum,
                actual_checksum="STORAGE_ERROR",
                status="FAIL",
                checked_at=checked_at,
                details=str(exc),
            )

        if not exists:
            self._db.update_one(
                BACKUPS_COLLECTION,
                {"backup_id": backup_id},
                {"checksum_status": "MISMATCH"},
            )
            self._audit.record_event(
                event_type="CHECKSUM_FAILED",
                severity="ERROR",
                dataset=meta.dataset,
                backup_id=backup_id,
                message=f"Backup artifact missing at '{meta.storage_key}' during integrity check.",
            )
            return ChecksumVerifyResult(
                backup_id=backup_id,
                dataset=meta.dataset,
                expected_checksum=meta.checksum,
                actual_checksum="FILE_MISSING",
                status="FAIL",
                checked_at=checked_at,
                details="Backup file is missing from storage.",
            )

        try:
            actual = self.compute_sha256_for_key(meta.storage_key)
        except StorageError as exc:
            self._db.update_one(
                BACKUPS_COLLECTION,
                {"backup_id": backup_id},
                {"checksum_status": "MISMATCH"},
            )
            self._audit.record_event(
                event_type="CHECKSUM_FAILED",
                severity="ERROR",
                dataset=meta.dataset,
                backup_id=backup_id,
                message=f"Failed reading '{meta.storage_key}' for SHA-256 verification: {exc}",
            )
            return ChecksumVerifyResult(
                backup_id=backup_id,
                dataset=meta.dataset,
                expected_checksum=meta.checksum,
                actual_checksum="STORAGE_ERROR",
                status="FAIL",
                checked_at=checked_at,
                details=str(exc),
            )
        passed = bool(meta.checksum) and (actual == meta.checksum)
        new_checksum_status = "VERIFIED" if passed else "MISMATCH"

        self._db.update_one(
            BACKUPS_COLLECTION,
            {"backup_id": backup_id},
            {"checksum_status": new_checksum_status},
        )

        if passed:
            self._audit.record_event(
                event_type="CHECKSUM_VERIFIED",
                severity="INFO",
                dataset=meta.dataset,
                backup_id=backup_id,
                message=f"SHA-256 integrity verified (PASS) for {backup_id}.",
                details={"checksum": actual},
            )
            details = "Recalculated SHA-256 matches original backup checksum."
        else:
            self._audit.record_event(
                event_type="CHECKSUM_FAILED",
                severity="ERROR",
                dataset=meta.dataset,
                backup_id=backup_id,
                message=(
                    f"Checksum mismatch detected for {backup_id}: "
                    f"expected {meta.checksum[:12]}..., got {actual[:12]}..."
                ),
                details={"expected": meta.checksum, "actual": actual},
            )
            details = "SHA-256 mismatch: backup file may be corrupted or modified."

        return ChecksumVerifyResult(
            backup_id=backup_id,
            dataset=meta.dataset,
            expected_checksum=meta.checksum,
            actual_checksum=actual,
            status="PASS" if passed else "FAIL",
            checked_at=checked_at,
            details=details,
        )
