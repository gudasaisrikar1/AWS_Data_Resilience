"""Domain schemas for datasets, backups, checksums, restores, validation, and audit."""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

Classification = Literal["Critical", "High", "Medium", "Low"]
BackupFrequency = Literal["manual", "hourly", "every_6_hours", "daily", "weekly"]

FREQUENCY_TO_MINUTES: dict[str, int] = {
    "manual": 0,
    "hourly": 60,
    "every_6_hours": 360,
    "daily": 1440,
    "weekly": 10080,
}

RESERVED_DATASET_PREFIXES = ("resilience_", "restore_test_", "test_", "system_")
DATASET_NAME_PATTERN = re.compile(r"^[a-z][a-z0-9_]{1,48}$")


class DatasetCreateRequest(BaseModel):
    dataset_name: str = Field(..., description="Lowercase identifier, e.g. customers")
    description: str = ""
    classification: Classification = "High"
    backup_frequency: BackupFrequency = "daily"
    schedule_interval_minutes: int | None = None
    retention_days: int = Field(default=30, ge=1, le=3650)
    seed_count: int = Field(default=0, ge=0, le=5000)

    @field_validator("dataset_name")
    @classmethod
    def validate_dataset_name(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not DATASET_NAME_PATTERN.match(cleaned):
            raise ValueError(
                "dataset_name must be 2-49 lowercase letters, digits, or underscores, starting with a letter."
            )
        if cleaned.startswith(RESERVED_DATASET_PREFIXES):
            raise ValueError(
                f"dataset_name cannot start with reserved prefixes: {RESERVED_DATASET_PREFIXES}"
            )
        return cleaned


class DatasetPolicyUpdateRequest(BaseModel):
    description: str | None = None
    classification: Classification | None = None
    backup_frequency: BackupFrequency | None = None
    schedule_interval_minutes: int | None = Field(default=None, ge=0, le=525600)
    retention_days: int | None = Field(default=None, ge=1, le=3650)


class DatasetSeedRequest(BaseModel):
    count: int = Field(default=10, ge=1, le=2000)


class DatasetMetadata(BaseModel):
    dataset_name: str
    description: str = ""
    classification: Classification = "High"
    backup_frequency: BackupFrequency = "daily"
    schedule_interval_minutes: int = 1440
    retention_days: int = 30
    record_count: int = 0
    last_backup_at: str | None = None
    last_backup_id: str | None = None
    last_backup_status: str = "NEVER_RUN"
    created_at: str
    updated_at: str


class BackupMetadata(BaseModel):
    backup_id: str
    dataset: str
    version: int
    created_at: str
    record_count: int
    file_size_bytes: int
    format: Literal["json"] = "json"
    checksum_algorithm: Literal["SHA256"] = "SHA256"
    checksum: str
    storage_key: str
    storage_location: str
    s3_version_id: str | None = None
    idempotency_key: str | None = None
    status: Literal["SUCCESS", "EMPTY", "FAILED"]
    validation_status: Literal["PENDING", "PASS", "FAIL"] = "PENDING"
    checksum_status: Literal["VERIFIED", "MISMATCH", "UNCHECKED"] = "VERIFIED"
    retention_days: int
    retention_expires_at: str
    trigger_type: Literal["manual", "scheduled"] = "manual"
    error_message: str | None = None


class ChecksumVerifyResult(BaseModel):
    backup_id: str
    dataset: str
    expected_checksum: str
    actual_checksum: str
    status: Literal["PASS", "FAIL"]
    checked_at: str
    details: str


class ValidationDiff(BaseModel):
    expected_count: int
    restored_count: int
    missing_record_ids: list[str] = Field(default_factory=list)
    additional_record_ids: list[str] = Field(default_factory=list)
    modified_record_ids: list[str] = Field(default_factory=list)
    modified_details: list[dict[str, Any]] = Field(default_factory=list)
    validation_status: Literal["PASS", "FAIL"]
    summary: str


class RecoveryReport(BaseModel):
    report_id: str
    backup_id: str
    dataset: str
    backup_version: int
    target_location: str
    restore_started_at: str
    restore_completed_at: str
    validation_completed_at: str
    restore_duration_seconds: float
    total_rto_seconds: float
    backup_age_seconds: float
    estimated_rpo_window: str
    records_expected: int
    records_recovered: int
    missing_records: int
    additional_records: int
    mismatched_records: int
    checksum_status: Literal["PASS", "FAIL"]
    restore_status: Literal["SUCCESS", "FAILED"]
    validation_status: Literal["PASS", "FAIL", "SKIPPED"]
    overall_recovery_status: Literal["PASS", "FAIL"]
    validation_diff: ValidationDiff | None = None
    error_message: str | None = None


class AuditEvent(BaseModel):
    event_id: str
    timestamp: str
    event_type: str
    severity: Literal["INFO", "WARNING", "ERROR"]
    dataset: str | None = None
    backup_id: str | None = None
    message: str
    details: dict[str, Any] = Field(default_factory=dict)


class SchedulerStatus(BaseModel):
    enabled: bool = False
    tick_interval_seconds: int = 30
    last_tick_at: str | None = None
    last_run_summary: dict[str, Any] = Field(default_factory=dict)
