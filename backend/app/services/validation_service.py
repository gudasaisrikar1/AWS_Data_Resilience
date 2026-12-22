"""Module 6: Recovery Validation service using canonical JSON record comparison."""

from __future__ import annotations

from typing import Any

from app.adapters.database.base import DatabaseAdapter
from app.models.schemas import ValidationDiff
from app.services.audit_service import AuditService
from app.services.backup_service import BackupService
from app.utils.canonical_json import canonicalize, extract_record_id


class ValidationService:
    """Compares expected backup records against restored records in test storage."""

    def __init__(
        self,
        db: DatabaseAdapter,
        backup_service: BackupService,
        audit: AuditService,
    ) -> None:
        self._db = db
        self._backups = backup_service
        self._audit = audit

    @staticmethod
    def compare_records(
        expected_records: list[dict[str, Any]],
        restored_records: list[dict[str, Any]],
    ) -> ValidationDiff:
        """Compare expected and restored records using canonical JSON serialization."""
        expected_by_id: dict[str, dict[str, Any]] = {}
        for idx, rec in enumerate(expected_records):
            rid = extract_record_id(rec, fallback_index=idx)
            expected_by_id[rid] = rec

        restored_by_id: dict[str, dict[str, Any]] = {}
        for idx, rec in enumerate(restored_records):
            rid = extract_record_id(rec, fallback_index=idx)
            restored_by_id[rid] = rec

        expected_ids = set(expected_by_id.keys())
        restored_ids = set(restored_by_id.keys())

        missing_ids = sorted(expected_ids - restored_ids)
        additional_ids = sorted(restored_ids - expected_ids)

        modified_ids: list[str] = []
        modified_details: list[dict[str, Any]] = []

        for rid in sorted(expected_ids & restored_ids):
            exp_rec = expected_by_id[rid]
            res_rec = restored_by_id[rid]
            # If expected snapshot lacked an auto-generated Mongo _id, ignore _id on restored row
            if "_id" not in exp_rec and "_id" in res_rec:
                res_rec = {k: v for k, v in res_rec.items() if k != "_id"}

            if canonicalize(exp_rec) != canonicalize(res_rec):
                modified_ids.append(rid)
                all_keys = sorted(set(exp_rec.keys()) | set(res_rec.keys()))
                changed_fields = [
                    {
                        "field": key,
                        "expected": exp_rec.get(key),
                        "actual": res_rec.get(key),
                    }
                    for key in all_keys
                    if canonicalize(exp_rec.get(key)) != canonicalize(res_rec.get(key))
                ]
                modified_details.append({"record_id": rid, "changes": changed_fields})

        passed = (
            len(expected_records) == len(restored_records)
            and not missing_ids
            and not additional_ids
            and not modified_ids
        )

        if passed:
            summary = (
                f"All {len(expected_records)} restored records match expected snapshot "
                f"using canonical JSON comparison."
            )
        else:
            summary = (
                f"Validation failed: expected={len(expected_records)}, "
                f"restored={len(restored_records)}, missing={len(missing_ids)}, "
                f"additional={len(additional_ids)}, modified={len(modified_ids)}."
            )

        return ValidationDiff(
            expected_count=len(expected_records),
            restored_count=len(restored_records),
            missing_record_ids=missing_ids,
            additional_record_ids=additional_ids,
            modified_record_ids=modified_ids,
            modified_details=modified_details,
            validation_status="PASS" if passed else "FAIL",
            summary=summary,
        )

    def validate_restored_collection(
        self,
        backup_id: str,
        dataset: str,
        target_collection: str,
        expected_records: list[dict[str, Any]],
    ) -> ValidationDiff:
        """Read restored records from target_collection and validate against backup."""
        restored_records = self._db.get_all_records(target_collection)
        diff = self.compare_records(expected_records, restored_records)

        self._backups.update_validation_status(backup_id, diff.validation_status)

        if diff.validation_status == "PASS":
            self._audit.record_event(
                event_type="VALIDATION_PASSED",
                severity="INFO",
                dataset=dataset,
                backup_id=backup_id,
                message=diff.summary,
                details={
                    "target_collection": target_collection,
                    "records_verified": diff.restored_count,
                },
            )
        else:
            self._audit.record_event(
                event_type="VALIDATION_FAILED",
                severity="ERROR",
                dataset=dataset,
                backup_id=backup_id,
                message=diff.summary,
                details={
                    "target_collection": target_collection,
                    "missing": diff.missing_record_ids,
                    "additional": diff.additional_record_ids,
                    "modified": diff.modified_record_ids,
                },
            )
        return diff
