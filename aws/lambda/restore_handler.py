"""AWS Lambda entrypoint for isolated recovery table restoration (Stage 10)."""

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
    """Verify snapshot SHA-256 and restore into isolated resilience_restore_test_<dataset>."""
    payload = event or {}
    backup_id = payload.get("backup_id")
    if not isinstance(backup_id, str) or not backup_id.strip():
        return {
            "statusCode": 400,
            "body": json.dumps({"error": "backup_id is required"}),
        }

    try:
        active_container = container or AppContainer()
        attempt = active_container.restore.restore_backup(backup_id.strip())
        body = {
            "backup_id": attempt.backup.backup_id,
            "dataset": attempt.backup.dataset,
            "target_collection": attempt.target_collection,
            "checksum_status": attempt.checksum_result.status,
            "restore_status": attempt.restore_status,
            "records_restored": attempt.restored_count,
            "restore_started_at": attempt.restore_started_at,
            "restore_completed_at": attempt.restore_completed_at,
            "restore_duration_seconds": attempt.restore_duration_seconds,
            "error_message": attempt.error_message,
        }
        status_code = 200 if attempt.restore_status == "SUCCESS" else 422
        logger.info(
            "Restore Lambda finished: backup_id=%s status=%s",
            attempt.backup.backup_id,
            attempt.restore_status,
        )
        return {"statusCode": status_code, "body": json.dumps(body, default=str)}

    except BackupNotFoundError as exc:
        return {"statusCode": 404, "body": json.dumps({"error": str(exc)})}
    except ResilienceError as exc:
        return {"statusCode": 400, "body": json.dumps({"error": str(exc)})}
    except Exception as exc:
        logger.exception("Restore Lambda unexpected failure: %s", exc)
        return {"statusCode": 500, "body": json.dumps({"error": str(exc)})}
