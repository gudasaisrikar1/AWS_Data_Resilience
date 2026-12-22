"""Stage 11: Configure EventBridge scheduled rule to invoke Backup Lambda via Boto3."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.aws_clients import DEFAULT_BOTO_CONFIG, create_boto3_session
from app.core.config import get_settings

DEFAULT_RULE_NAME = "resilience-scheduled-backups"


def configure_eventbridge_schedule(
    events_client: Any,
    lambda_client: Any,
    lambda_arn: str,
    schedule_expression: str = "rate(1 day)",
    rule_name: str = DEFAULT_RULE_NAME,
    dataset_name: str | None = None,
    dlq_arn: str | None = None,
) -> dict[str, Any]:
    """Create/update an EventBridge rule, grant invoke permission, and wire target."""
    if "rate(1 minute)" in schedule_expression or "rate(0" in schedule_expression:
        raise ValueError("Refusing high-frequency sub-minute schedule to protect AWS costs.")

    rule_resp = events_client.put_rule(
        Name=rule_name,
        ScheduleExpression=schedule_expression,
        State="ENABLED",
        Description="Scheduled backup trigger for Data Resilience Plane",
    )
    rule_arn = rule_resp["RuleArn"]

    # Grant EventBridge permission to invoke the Backup Lambda (ignore if already added)
    statement_id = f"{rule_name}-invoke"
    try:
        lambda_client.add_permission(
            FunctionName=lambda_arn,
            StatementId=statement_id,
            Action="lambda:InvokeFunction",
            Principal="events.amazonaws.com",
            SourceArn=rule_arn,
        )
    except lambda_client.exceptions.ResourceConflictException:
        pass

    target_input: dict[str, Any] = {"force": False}
    if dataset_name:
        target_input["dataset_name"] = dataset_name

    target: dict[str, Any] = {
        "Id": "BackupLambdaTarget",
        "Arn": lambda_arn,
        "Input": json.dumps(target_input),
        "RetryPolicy": {
            "MaximumRetryAttempts": 2,
            "MaximumEventAgeInSeconds": 3600,
        },
    }
    if dlq_arn:
        target["DeadLetterConfig"] = {"Arn": dlq_arn}

    events_client.put_targets(Rule=rule_name, Targets=[target])
    return {
        "rule_name": rule_name,
        "rule_arn": rule_arn,
        "schedule_expression": schedule_expression,
        "target_lambda_arn": lambda_arn,
        "dlq_configured": bool(dlq_arn),
        "state": "ENABLED",
    }


def remove_eventbridge_schedule(
    events_client: Any,
    lambda_client: Any,
    lambda_arn: str,
    rule_name: str = DEFAULT_RULE_NAME,
) -> dict[str, Any]:
    """Remove EventBridge target, Lambda permission, and rule cleanly."""
    events_client.remove_targets(Rule=rule_name, Ids=["BackupLambdaTarget"])
    try:
        lambda_client.remove_permission(
            FunctionName=lambda_arn,
            StatementId=f"{rule_name}-invoke",
        )
    except Exception:
        pass
    events_client.delete_rule(Name=rule_name)
    return {"rule_name": rule_name, "deleted": True}


def main() -> None:
    parser = argparse.ArgumentParser(description="Stage 11 EventBridge schedule setup")
    parser.add_argument("--lambda-arn", required=True, help="ARN of Backup Lambda function")
    parser.add_argument("--schedule", default="rate(1 day)", help="EventBridge rate/cron expression")
    parser.add_argument("--rule-name", default=DEFAULT_RULE_NAME)
    parser.add_argument("--dataset", default=None, help="Optional single dataset name")
    parser.add_argument("--dlq-arn", default=None, help="Optional SQS DLQ ARN for failed invocations")
    parser.add_argument("--delete", action="store_true", help="Remove the EventBridge rule")
    args = parser.parse_args()

    cfg = get_settings()
    session = create_boto3_session(cfg)
    events_client = session.client("events", config=DEFAULT_BOTO_CONFIG)
    lambda_client = session.client("lambda", config=DEFAULT_BOTO_CONFIG)

    if args.delete:
        print(json.dumps(remove_eventbridge_schedule(events_client, lambda_client, args.lambda_arn, args.rule_name), indent=2))
        return

    res = configure_eventbridge_schedule(
        events_client=events_client,
        lambda_client=lambda_client,
        lambda_arn=args.lambda_arn,
        schedule_expression=args.schedule,
        rule_name=args.rule_name,
        dataset_name=args.dataset,
        dlq_arn=args.dlq_arn,
    )
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
