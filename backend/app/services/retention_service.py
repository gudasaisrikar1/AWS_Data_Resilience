"""Module 9: Retention Management service with latest-valid-backup protection."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from app.adapters.database.base import DatabaseAdapter
from app.adapters.storage.base import StorageAdapter
from app.models.schemas import BackupMetadata
from app.services.audit_service import AuditService
from app.services.backup_service import BackupService
from app.services.checksum_service import BACKUPS_COLLECTION
from app.utils.time_utils import parse_iso, utc_now


class RetentionService:
    """Identifies expired backups and performs controlled, safe deletion."""

    def __init__(
        self,
        db: DatabaseAdapter,
        storage: StorageAdapter,
        backup_service: BackupService,
        audit: AuditService,
    ) -> None:
        self._db = db
        self._storage = storage
        self._backups = backup_service
        self._audit = audit

    def _latest_valid_backup_ids(self, backups: list[BackupMetadata]) -> set[str]:
        """Find the newest valid backup ID per dataset so it is never deleted."""
        latest_by_dataset: dict[str, BackupMetadata] = {}
        for bkp in backups:
            if bkp.status in ("SUCCESS", "EMPTY") and bkp.checksum_status != "MISMATCH":
                existing = latest_by_dataset.get(bkp.dataset)
                if existing is None or bkp.version > existing.version:
                    latest_by_dataset[bkp.dataset] = bkp
        return {bkp.backup_id for bkp in latest_by_dataset.values()}

    def evaluate_retention(self, now: datetime | None = None) -> list[dict[str, Any]]:
        """Evaluate every backup against its retention expiry and safety rules."""
        ref_now = now or utc_now()
        backups = self._backups.list_backups()
        protected_ids = self._latest_valid_backup_ids(backups)

        evaluations: list[dict[str, Any]] = []
        for bkp in backups:
            expires_at = parse_iso(bkp.retention_expires_at)
            is_expired = expires_at <= ref_now
            is_protected = bkp.backup_id in protected_ids
            eligible = is_expired and not is_protected

            if is_protected and is_expired:
                reason = "Expired, but protected as latest valid backup for dataset"
            elif is_protected:
                reason = "Active & protected (latest valid backup)"
            elif is_expired:
                reason = "Expired and eligible for controlled deletion"
            else:
                reason = "Within retention window"

            evaluations.append(
                {
                    "backup_id": bkp.backup_id,
                    "dataset": bkp.dataset,
                    "version": bkp.version,
                    "created_at": bkp.created_at,
                    "retention_days": bkp.retention_days,
                    "retention_expires_at": bkp.retention_expires_at,
                    "file_size_bytes": bkp.file_size_bytes,
                    "status": bkp.status,
                    "is_expired": is_expired,
                    "is_latest_valid": is_protected,
                    "eligible_for_deletion": eligible,
                    "reason": reason,
                }
            )
        return evaluations

    def purge_expired_backups(
        self,
        backup_ids: list[str] | None = None,
        dry_run: bool = False,
        now: datetime | None = None,
    ) -> dict[str, Any]:
        """Delete eligible expired backups while protecting latest valid snapshots."""
        evaluations = self.evaluate_retention(now=now)
        requested_set = set(backup_ids) if backup_ids else None

        deleted: list[str] = []
        skipped_protected: list[str] = []
        skipped_not_expired: list[str] = []

        for item in evaluations:
            bid = item["backup_id"]
            if requested_set is not None and bid not in requested_set:
                continue

            if not item["is_expired"]:
                skipped_not_expired.append(bid)
                continue

            if item["is_latest_valid"]:
                skipped_protected.append(bid)
                continue

            if not dry_run:
                meta = self._backups.get_backup(bid)
                if meta.storage_key:
                    self._storage.delete(meta.storage_key)
                self._db.delete_one(BACKUPS_COLLECTION, {"backup_id": bid})
            deleted.append(bid)

        self._audit.record_event(
            event_type="RETENTION_CLEANUP",
            severity="INFO",
            message=(
                f"Retention cleanup ({'dry-run' if dry_run else 'executed'}): "
                f"deleted={len(deleted)}, protected_skipped={len(skipped_protected)}"
            ),
            details={
                "dry_run": dry_run,
                "deleted": deleted,
                "skipped_protected": skipped_protected,
                "skipped_not_expired": skipped_not_expired,
            },
        )
        return {
            "dry_run": dry_run,
            "deleted_count": len(deleted),
            "deleted_backup_ids": deleted,
            "skipped_protected": skipped_protected,
            "skipped_not_expired": skipped_not_expired,
        }
