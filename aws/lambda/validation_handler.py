"""AWS Lambda entrypoint for canonical JSON recovery validation and RTO reporting (Stage 10)."""

from __future__ import annotations

import json
import logging
import sys
from pathlib import Path
from typing import Any

_BACKEND_DIR = Path(__file__).resolve().parents[2] / "backend"
if _BACKEND_DIR.is_dir() and str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

from app.container import AppContainer  # noqa: E402
from app.core.exceptions import BackupNotFoundError, ResilienceError  # noqa: E402

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)


def lambda_handler(
    event: dict[str, Any] | None,
    _context: Any,
    container: AppContainer | None = None,
) -> dict[str, Any]:
    """Validate an already-restored test table against its S3 backup and record RTO."""
    payload = event or {}
    backup_id = payload.get("backup_id")
    if not isinstance(backup_id, str) or not backup_id.strip():
        return {
            "statusCode": 400,
            "body": json.dumps({"error": "backup_id is required"}),
        }

    try:
        active_container = container or AppContainer()
        report = active_container.reporting.complete_or_revalidate(backup_id.strip())
        logger.info(
            "Validation Lambda finished: report_id=%s status=%s",
            report.report_id,
            report.overall_recovery_status,
        )
        return {
            "statusCode": 200,
            "body": json.dumps(report.model_dump(), default=str),
        }

    except BackupNotFoundError as exc:
        return {"statusCode": 404, "body": json.dumps({"error": str(exc)})}
    except ResilienceError as exc:
        return {"statusCode": 400, "body": json.dumps({"error": str(exc)})}
    except Exception as exc:
        logger.exception("Validation Lambda unexpected failure: %s", exc)
        return {"statusCode": 500, "body": json.dumps({"error": str(exc)})}
