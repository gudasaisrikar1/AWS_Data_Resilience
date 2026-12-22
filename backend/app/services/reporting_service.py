"""Module 7: RTO Measurement and Recovery Reporting service."""

from __future__ import annotations

import csv
import io
import json
import time
import uuid
from pathlib import Path

from app.adapters.database.base import DatabaseAdapter
from app.core.exceptions import BackupNotFoundError
from app.models.schemas import ChecksumVerifyResult, RecoveryReport
from app.services.backup_service import BackupService
from app.services.dataset_service import DatasetService
from app.services.restore_service import RestoreAttemptResult, RestoreService
from app.services.validation_service import ValidationService
from app.utils.time_utils import format_duration_human, parse_iso, utc_now, utc_now_iso

REPORTS_COLLECTION = "resilience_recovery_reports"


class ReportingService:
    """Orchestrates full recovery verification, measures real RTO/RPO, and exports reports."""

    def __init__(
        self,
        db: DatabaseAdapter,
        reports_dir: Path | None,
        dataset_service: DatasetService,
        backup_service: BackupService,
        restore_service: RestoreService,
        validation_service: ValidationService,
    ) -> None:
        self._db = db
        self._reports_dir = reports_dir.resolve() if reports_dir is not None else None
        if self._reports_dir is not None:
            self._reports_dir.mkdir(parents=True, exist_ok=True)
        self._datasets = dataset_service
        self._backups = backup_service
        self._restore = restore_service
        self._validation = validation_service

    def _estimate_rpo_window(self, dataset_name: str, backup_age_seconds: float) -> str:
        """Describe potential data-loss window (RPO context) from policy & backup age."""
        try:
            dataset = self._datasets.get_dataset(dataset_name)
            freq = dataset.backup_frequency
            policy_minutes = dataset.schedule_interval_minutes
        except Exception:
            freq = "manual"
            policy_minutes = 0

        age_text = format_duration_human(max(backup_age_seconds, 0.0))
        if freq == "manual" or policy_minutes == 0:
            return f"Snapshot age: {age_text} (manual backup policy — RPO depends on manual trigger cadence)"
        return (
            f"Snapshot age: {age_text} "
            f"(scheduled policy: {freq} / every {policy_minutes} min max target RPO)"
        )

    def _persist_report(self, report: RecoveryReport) -> RecoveryReport:
        """Save report to DB and optionally write a local JSON report artifact."""
        payload = report.model_dump()
        self._db.insert_one(REPORTS_COLLECTION, payload)
        if self._reports_dir is not None:
            report_file = self._reports_dir / f"{report.report_id}.json"
            report_file.write_text(
                json.dumps(payload, indent=2, ensure_ascii=False, default=str),
                encoding="utf-8",
            )
        return report

    def finalize_restore_with_validation(
        self,
        attempt: RestoreAttemptResult,
    ) -> RecoveryReport:
        """Validate a completed restore attempt and record real end-to-end RTO metrics."""
        backup = attempt.backup
        backup_age_seconds = round(
            max(
                0.0,
                (
                    parse_iso(attempt.restore_started_at) - parse_iso(backup.created_at)
                ).total_seconds(),
            ),
            3,
        )
        rpo_context = self._estimate_rpo_window(backup.dataset, backup_age_seconds)
        report_id = f"REP_{uuid.uuid4().hex[:10].upper()}"

        if attempt.restore_status != "SUCCESS":
            validation_completed_at = utc_now_iso()
            total_rto = round(time.perf_counter() - attempt.start_perf, 6)
            report = RecoveryReport(
                report_id=report_id,
                backup_id=backup.backup_id,
                dataset=backup.dataset,
                backup_version=backup.version,
                target_location=attempt.target_collection,
                restore_started_at=attempt.restore_started_at,
                restore_completed_at=attempt.restore_completed_at,
                validation_completed_at=validation_completed_at,
                restore_duration_seconds=attempt.restore_duration_seconds,
                total_rto_seconds=total_rto,
                backup_age_seconds=backup_age_seconds,
                estimated_rpo_window=rpo_context,
                records_expected=backup.record_count,
                records_recovered=attempt.restored_count,
                missing_records=backup.record_count,
                additional_records=0,
                mismatched_records=0,
                checksum_status=attempt.checksum_result.status,
                restore_status="FAILED",
                validation_status="SKIPPED",
                overall_recovery_status="FAIL",
                validation_diff=None,
                error_message=attempt.error_message,
            )
            return self._persist_report(report)

        diff = self._validation.validate_restored_collection(
            backup_id=backup.backup_id,
            dataset=backup.dataset,
            target_collection=attempt.target_collection,
            expected_records=attempt.expected_records,
        )
        validation_completed_at = utc_now_iso()
        total_rto = round(time.perf_counter() - attempt.start_perf, 6)
        overall_pass = (
            attempt.checksum_result.status == "PASS"
            and attempt.restore_status == "SUCCESS"
            and diff.validation_status == "PASS"
        )

        report = RecoveryReport(
            report_id=report_id,
            backup_id=backup.backup_id,
            dataset=backup.dataset,
            backup_version=backup.version,
            target_location=attempt.target_collection,
            restore_started_at=attempt.restore_started_at,
            restore_completed_at=attempt.restore_completed_at,
            validation_completed_at=validation_completed_at,
            restore_duration_seconds=attempt.restore_duration_seconds,
            total_rto_seconds=total_rto,
            backup_age_seconds=backup_age_seconds,
            estimated_rpo_window=rpo_context,
            records_expected=diff.expected_count,
            records_recovered=diff.restored_count,
            missing_records=len(diff.missing_record_ids),
            additional_records=len(diff.additional_record_ids),
            mismatched_records=len(diff.modified_record_ids),
            checksum_status=attempt.checksum_result.status,
            restore_status="SUCCESS",
            validation_status=diff.validation_status,
            overall_recovery_status="PASS" if overall_pass else "FAIL",
            validation_diff=diff,
        )
        return self._persist_report(report)

    def run_full_recovery_test(self, backup_id: str) -> RecoveryReport:
        """Execute restore + validation and record real end-to-end RTO metrics."""
        attempt: RestoreAttemptResult = self._restore.restore_backup(backup_id)
        return self.finalize_restore_with_validation(attempt)

    def complete_or_revalidate(
        self,
        backup_id: str,
        in_memory_attempt: RestoreAttemptResult | None = None,
    ) -> RecoveryReport:
        """Complete guided Step 5 validation or re-validate an already restored test table."""
        if in_memory_attempt is not None:
            return self.finalize_restore_with_validation(in_memory_attempt)

        session = self._restore.get_persisted_session(backup_id)
        if session is None:
            raise BackupNotFoundError(
                "No restore session found for this backup. Run Step 4 (Restore) first."
            )

        backup = self._backups.get_backup(backup_id)
        expected_records = []
        if session.get("restore_status") == "SUCCESS":
            payload = self._backups.read_backup_payload(backup_id, verify_envelope=True)
            expected_records = list(payload.get("records", []))

        elapsed_total = max(
            float(session.get("restore_duration_seconds", 0.0)),
            (utc_now() - parse_iso(session["restore_started_at"])).total_seconds(),
        )
        # Reconstruct start_perf relative to now so finalize_restore_with_validation measures accurately
        synthetic_start_perf = time.perf_counter() - elapsed_total

        attempt = RestoreAttemptResult(
            backup=backup,
            checksum_result=ChecksumVerifyResult(
                backup_id=backup.backup_id,
                dataset=backup.dataset,
                expected_checksum=backup.checksum,
                actual_checksum=backup.checksum if session.get("checksum_status") == "PASS" else "MISMATCH",
                status=session.get("checksum_status", "FAIL"),
                checked_at=session.get("restore_completed_at", utc_now_iso()),
                details=session.get("checksum_details", ""),
            ),
            target_collection=session["target_collection"],
            restore_started_at=session["restore_started_at"],
            restore_completed_at=session["restore_completed_at"],
            restore_duration_seconds=float(session["restore_duration_seconds"]),
            start_perf=synthetic_start_perf,
            expected_records=expected_records,
            restored_count=int(session.get("restored_count", 0)),
            restore_status=session["restore_status"],
            error_message=session.get("error_message"),
        )
        return self.finalize_restore_with_validation(attempt)

    def list_reports(self, dataset_name: str | None = None) -> list[RecoveryReport]:
        """List recovery reports, newest first."""
        query = {"dataset": dataset_name} if dataset_name else {}
        docs = self._db.find(
            REPORTS_COLLECTION,
            query=query,
            sort_by="restore_started_at",
            descending=True,
        )
        return [RecoveryReport(**{k: v for k, v in doc.items() if k != "_id"}) for doc in docs]

    def get_report(self, report_id: str) -> RecoveryReport:
        """Fetch a single recovery report by ID."""
        doc = self._db.find_one(REPORTS_COLLECTION, {"report_id": report_id})
        if doc is None:
            raise BackupNotFoundError(f"Recovery report '{report_id}' not found.")
        return RecoveryReport(**{k: v for k, v in doc.items() if k != "_id"})

    def export_reports_csv(self, reports: list[RecoveryReport]) -> str:
        """Render recovery reports as CSV for download."""
        buffer = io.StringIO()
        fieldnames = [
            "report_id",
            "backup_id",
            "dataset",
            "backup_version",
            "target_location",
            "restore_started_at",
            "restore_completed_at",
            "validation_completed_at",
            "restore_duration_seconds",
            "total_rto_seconds",
            "backup_age_seconds",
            "estimated_rpo_window",
            "records_expected",
            "records_recovered",
            "missing_records",
            "additional_records",
            "mismatched_records",
            "checksum_status",
            "restore_status",
            "validation_status",
            "overall_recovery_status",
            "error_message",
        ]
        writer = csv.DictWriter(buffer, fieldnames=fieldnames)
        writer.writeheader()
        for rep in reports:
            row = rep.model_dump(exclude={"validation_diff"})
            writer.writerow(row)
        return buffer.getvalue()
