"""AWS Lambda entrypoint for isolated restore and recovery validation (Stage 5+)."""

from __future__ import annotations

import json
import logging
from typing import Any

from app.container import AppContainer

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)


def lambda_handler(event: dict[str, Any], _context: Any) -> dict[str, Any]:
    """Run checksum check, isolated test restore, canonical validation, and RTO report."""
    backup_id = event.get("backup_id")
    if not backup_id:
        return {
            "statusCode": 400,
            "body": json.dumps({"error": "backup_id is required"}),
        }

    container = AppContainer()
    report = container.reporting.run_full_recovery_test(backup_id)
    logger.info("Restore/Validation Lambda finished: %s", report.report_id)
    return {
        "statusCode": 200,
        "body": json.dumps(report.model_dump(), default=str),
    }
