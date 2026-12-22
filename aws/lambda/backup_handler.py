"""AWS Lambda entrypoint for EventBridge-scheduled and on-demand backups (Stage 10).

Reuses BackupService and SchedulerService from backend/app without duplicating business logic.
"""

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
from app.core.exceptions import ResilienceError  # noqa: E402

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)


def lambda_handler(
    event: dict[str, Any] | None,
    context: Any,
    container: AppContainer | None = None,
) -> dict[str, Any]:
    """Execute scheduled backups or a single-dataset backup safely on Lambda retries."""
    payload = event or {}
    request_id = getattr(context, "aws_request_id", None) or payload.get("idempotency_key")

    try:
        active_container = container or AppContainer()
        dataset_name = payload.get("dataset_name")

        if dataset_name:
            if not isinstance(dataset_name, str) or not dataset_name.strip():
                return {
                    "statusCode": 400,
                    "body": json.dumps({"error": "dataset_name must be a non-empty string"}),
                }
            meta = active_container.backups.create_backup(
                dataset_name.strip(),
                trigger_type="scheduled",
                idempotency_key=request_id,
            )
            body = meta.model_dump()
        else:
            body = active_container.scheduler.run_due_backups(
                force_all_scheduled=bool(payload.get("force", False))
            )

        logger.info("Backup Lambda completed: trigger_dataset=%s", dataset_name or "SCHEDULED_ALL")
        return {"statusCode": 200, "body": json.dumps(body, default=str)}

    except ResilienceError as exc:
        logger.warning("Backup Lambda validation/domain error: %s", exc)
        return {"statusCode": 400, "body": json.dumps({"error": str(exc)})}
    except Exception as exc:
        logger.exception("Backup Lambda unexpected failure: %s", exc)
        return {"statusCode": 500, "body": json.dumps({"error": str(exc)})}
