"""Module 8: Local Backup Scheduler service (uses the same BackupService as manual runs)."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from app.adapters.database.base import DatabaseAdapter
from app.models.schemas import DatasetMetadata, SchedulerStatus
from app.services.audit_service import AuditService
from app.services.backup_service import BackupService
from app.services.dataset_service import DatasetService
from app.utils.time_utils import parse_iso, utc_now, utc_now_iso

SCHEDULER_COLLECTION = "resilience_scheduler_state"
SCHEDULER_DOC_ID = "local_scheduler"


class SchedulerService:
    """Evaluates dataset backup schedules and executes due backups cleanly."""

    def __init__(
        self,
        db: DatabaseAdapter,
        dataset_service: DatasetService,
        backup_service: BackupService,
        audit: AuditService,
    ) -> None:
        self._db = db
        self._datasets = dataset_service
        self._backups = backup_service
        self._audit = audit

    def get_status(self) -> SchedulerStatus:
        """Read persisted scheduler configuration and last run summary."""
        doc = self._db.find_one(SCHEDULER_COLLECTION, {"scheduler_id": SCHEDULER_DOC_ID})
        if doc is None:
            status = SchedulerStatus(enabled=False, tick_interval_seconds=30)
            self._db.insert_one(
                SCHEDULER_COLLECTION,
                {"scheduler_id": SCHEDULER_DOC_ID, **status.model_dump()},
            )
            return status
        clean = {k: v for k, v in doc.items() if k not in ("_id", "scheduler_id")}
        return SchedulerStatus(**clean)

    def configure(
        self,
        enabled: bool | None = None,
        tick_interval_seconds: int | None = None,
    ) -> SchedulerStatus:
        """Persist scheduler enabled state and polling interval."""
        current = self.get_status()
        updates: dict[str, Any] = {}
        if enabled is not None:
            updates["enabled"] = enabled
        if tick_interval_seconds is not None:
            updates["tick_interval_seconds"] = max(5, tick_interval_seconds)
        if updates:
            self._db.update_one(
                SCHEDULER_COLLECTION,
                {"scheduler_id": SCHEDULER_DOC_ID},
                updates,
                upsert=True,
            )
            self._audit.record_event(
                event_type="SCHEDULER_CONFIGURED",
                severity="INFO",
                message=f"Scheduler updated: {updates}",
                details=updates,
            )
        return self.get_status()

    @staticmethod
    def is_dataset_due(dataset: DatasetMetadata, now: datetime) -> bool:
        """Return True if a dataset's schedule interval has elapsed."""
        if dataset.backup_frequency == "manual" or dataset.schedule_interval_minutes <= 0:
            return False
        if not dataset.last_backup_at:
            return True
        last_dt = parse_iso(dataset.last_backup_at)
        elapsed_minutes = (now - last_dt).total_seconds() / 60.0
        return elapsed_minutes >= dataset.schedule_interval_minutes

    def get_schedule_plan(self) -> list[dict[str, Any]]:
        """Return upcoming schedule status for every dataset."""
        now = utc_now()
        plan: list[dict[str, Any]] = []
        for ds in self._datasets.list_datasets():
            if ds.backup_frequency == "manual" or ds.schedule_interval_minutes <= 0:
                next_due_at = None
                is_due = False
            elif not ds.last_backup_at:
                next_due_at = now.isoformat()
                is_due = True
            else:
                next_dt = parse_iso(ds.last_backup_at) + timedelta(
                    minutes=ds.schedule_interval_minutes
                )
                next_due_at = next_dt.isoformat()
                is_due = next_dt <= now

            plan.append(
                {
                    "dataset_name": ds.dataset_name,
                    "classification": ds.classification,
                    "backup_frequency": ds.backup_frequency,
                    "schedule_interval_minutes": ds.schedule_interval_minutes,
                    "last_backup_at": ds.last_backup_at,
                    "next_due_at": next_due_at,
                    "is_due_now": is_due,
                }
            )
        return plan

    def run_due_backups(self, force_all_scheduled: bool = False) -> dict[str, Any]:
        """Run backups for all datasets whose policy schedule is due."""
        now = utc_now()
        now_iso = now.isoformat()
        datasets = self._datasets.list_datasets()

        triggered: list[dict[str, Any]] = []
        skipped: list[str] = []
        errors: list[dict[str, str]] = []

        for ds in datasets:
            if ds.backup_frequency == "manual" or ds.schedule_interval_minutes <= 0:
                skipped.append(ds.dataset_name)
                continue

            if not force_all_scheduled and not self.is_dataset_due(ds, now):
                skipped.append(ds.dataset_name)
                continue

            try:
                meta = self._backups.create_backup(ds.dataset_name, trigger_type="scheduled")
                triggered.append(
                    {
                        "dataset": ds.dataset_name,
                        "backup_id": meta.backup_id,
                        "status": meta.status,
                    }
                )
            except Exception as exc:
                errors.append({"dataset": ds.dataset_name, "error": str(exc)})

        summary = {
            "executed_at": now_iso,
            "triggered_count": len(triggered),
            "triggered": triggered,
            "skipped_count": len(skipped),
            "skipped": skipped,
            "error_count": len(errors),
            "errors": errors,
        }

        self._db.update_one(
            SCHEDULER_COLLECTION,
            {"scheduler_id": SCHEDULER_DOC_ID},
            {"last_tick_at": now_iso, "last_run_summary": summary},
            upsert=True,
        )

        self._audit.record_event(
            event_type="SCHEDULER_RUN",
            severity="ERROR" if errors else "INFO",
            message=(
                f"Scheduler pass completed: triggered={len(triggered)}, "
                f"skipped={len(skipped)}, errors={len(errors)}"
            ),
            details=summary,
        )
        return summary
