"""Module 10: Monitoring and Audit History service (local logs, DB audit trail & CloudWatch)."""

from __future__ import annotations

import json
import logging
import time
import uuid
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any, Literal

from botocore.exceptions import BotoCoreError, ClientError

from app.adapters.database.base import DatabaseAdapter
from app.models.schemas import AuditEvent
from app.utils.time_utils import utc_now_iso

AUDIT_COLLECTION = "resilience_audit_logs"

_SENSITIVE_KEYS = frozenset(
    {
        "aws_access_key_id",
        "aws_secret_access_key",
        "aws_session_token",
        "api_auth_token",
        "password",
        "secret",
        "records",
        "email",
        "phone",
    }
)


def sanitize_log_details(details: dict[str, Any] | None) -> dict[str, Any]:
    """Redact credentials, customer PII, and bulk record payloads before logging."""
    if not details:
        return {}
    cleaned: dict[str, Any] = {}
    for key, val in details.items():
        if str(key).lower() in _SENSITIVE_KEYS:
            cleaned[key] = "[REDACTED]"
        elif isinstance(val, dict):
            cleaned[key] = sanitize_log_details(val)
        else:
            cleaned[key] = val
    return cleaned


class CloudWatchLogShipper:
    """Ships structured JSON audit logs to Amazon CloudWatch Logs via Boto3."""

    def __init__(
        self,
        logs_client: Any,
        log_group: str = "/aws/data-resilience/app",
        log_stream: str = "resilience-events",
    ) -> None:
        self._client = logs_client
        self._log_group = log_group
        self._log_stream = log_stream
        self._initialized = False

    def _ensure_stream(self) -> None:
        if self._initialized:
            return
        try:
            self._client.create_log_group(logGroupName=self._log_group)
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") != "ResourceAlreadyExistsException":
                raise
        try:
            self._client.create_log_stream(
                logGroupName=self._log_group,
                logStreamName=self._log_stream,
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") != "ResourceAlreadyExistsException":
                raise
        self._initialized = True

    def emit(self, payload: dict[str, Any]) -> bool:
        """Emit one sanitized JSON log event to CloudWatch Logs."""
        try:
            self._ensure_stream()
            self._client.put_log_events(
                logGroupName=self._log_group,
                logStreamName=self._log_stream,
                logEvents=[
                    {
                        "timestamp": int(time.time() * 1000),
                        "message": json.dumps(payload, default=str),
                    }
                ],
            )
            return True
        except (ClientError, BotoCoreError):
            return False


def _build_logger(log_dir: Path | None) -> logging.Logger:
    """Create a structured local logger (stdout + rotating file when log_dir is given)."""
    logger = logging.getLogger("data_resilience")
    logger.setLevel(logging.INFO)
    if logger.handlers:
        return logger

    formatter = logging.Formatter(
        "%(asctime)s | %(levelname)s | %(message)s",
        datefmt="%Y-%m-%dT%H:%M:%SZ",
    )
    stream_handler = logging.StreamHandler()
    stream_handler.setFormatter(formatter)
    logger.addHandler(stream_handler)

    if log_dir is not None:
        log_dir.mkdir(parents=True, exist_ok=True)
        file_handler = RotatingFileHandler(
            log_dir / "resilience.log",
            maxBytes=2_000_000,
            backupCount=3,
            encoding="utf-8",
        )
        file_handler.setFormatter(formatter)
        logger.addHandler(file_handler)

    return logger


class AuditService:
    """Persists operational audit events to DB, local logs, and optional CloudWatch Logs."""

    def __init__(
        self,
        db: DatabaseAdapter,
        log_dir: Path | None = None,
        cloudwatch_shipper: CloudWatchLogShipper | None = None,
    ) -> None:
        self._db = db
        self._logger = _build_logger(log_dir)
        self._cw = cloudwatch_shipper

    def record_event(
        self,
        event_type: str,
        message: str,
        severity: Literal["INFO", "WARNING", "ERROR"] = "INFO",
        dataset: str | None = None,
        backup_id: str | None = None,
        details: dict[str, Any] | None = None,
    ) -> AuditEvent:
        """Record an audit event in application logs, CloudWatch (if enabled), and DB."""
        safe_details = sanitize_log_details(details)
        event = AuditEvent(
            event_id=f"EVT_{uuid.uuid4().hex[:12].upper()}",
            timestamp=utc_now_iso(),
            event_type=event_type,
            severity=severity,
            dataset=dataset,
            backup_id=backup_id,
            message=message,
            details=safe_details,
        )
        log_line = (
            f"[{event.event_type}] dataset={dataset or '-'} backup={backup_id or '-'} | {message}"
        )
        if severity == "ERROR":
            self._logger.error(log_line)
        elif severity == "WARNING":
            self._logger.warning(log_line)
        else:
            self._logger.info(log_line)

        if self._cw is not None:
            self._cw.emit(event.model_dump())

        self._db.insert_one(AUDIT_COLLECTION, event.model_dump())
        return event

    def list_events(
        self,
        dataset: str | None = None,
        event_type: str | None = None,
        limit: int = 100,
    ) -> list[AuditEvent]:
        """Return recent audit events filtered optionally by dataset or event_type."""
        query: dict[str, Any] = {}
        if dataset:
            query["dataset"] = dataset
        if event_type:
            query["event_type"] = event_type
        docs = self._db.find(
            AUDIT_COLLECTION,
            query=query,
            sort_by="timestamp",
            descending=True,
            limit=limit,
        )
        return [AuditEvent(**{k: v for k, v in doc.items() if k != "_id"}) for doc in docs]
