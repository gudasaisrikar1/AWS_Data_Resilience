"""Centralized Boto3 session, client/resource factory, and connectivity diagnostics."""

from __future__ import annotations

import os
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import (
    BotoCoreError,
    ClientError,
    NoCredentialsError,
    PartialCredentialsError,
    ProfileNotFound,
)

from app.core.config import Settings, get_settings
from app.core.exceptions import ConfigurationError

DEFAULT_BOTO_CONFIG = Config(
    retries={"max_attempts": 5, "mode": "adaptive"},
    connect_timeout=5,
    read_timeout=15,
)


def create_boto3_session(settings: Settings | None = None) -> boto3.Session:
    """Create a Boto3 Session using IAM roles (EC2/Lambda) or an explicit local profile.

    Never reads or accepts hardcoded access keys from source code.
    """
    cfg = settings or get_settings()
    cfg.validate_aws_settings(require_s3_bucket=False)

    # An empty AWS_PROFILE="" from .env makes botocore look for a literal "" profile;
    # clear it so botocore uses the standard IAM role / env / default credential chain.
    if os.environ.get("AWS_PROFILE") == "":
        os.environ.pop("AWS_PROFILE", None)

    session_kwargs: dict[str, Any] = {"region_name": cfg.aws_region}
    if cfg.aws_profile:
        session_kwargs["profile_name"] = cfg.aws_profile

    try:
        return boto3.Session(**session_kwargs)
    except ProfileNotFound as exc:
        raise ConfigurationError(
            f"AWS_PROFILE '{cfg.aws_profile}' was not found in ~/.aws/credentials or ~/.aws/config."
        ) from exc


def get_sts_client(session: boto3.Session) -> Any:
    """Return a configured AWS STS client."""
    return session.client("sts", config=DEFAULT_BOTO_CONFIG)


def get_s3_client(session: boto3.Session) -> Any:
    """Return a configured Amazon S3 client."""
    return session.client("s3", config=DEFAULT_BOTO_CONFIG)


def get_dynamodb_client(session: boto3.Session) -> Any:
    """Return a configured Amazon DynamoDB low-level client."""
    return session.client("dynamodb", config=DEFAULT_BOTO_CONFIG)


def get_dynamodb_resource(session: boto3.Session) -> Any:
    """Return a configured Amazon DynamoDB Table resource interface."""
    return session.resource("dynamodb", config=DEFAULT_BOTO_CONFIG)


def get_logs_client(session: boto3.Session) -> Any:
    """Return a configured Amazon CloudWatch Logs client."""
    return session.client("logs", config=DEFAULT_BOTO_CONFIG)


def _format_client_error(exc: ClientError) -> str:
    code = exc.response.get("Error", {}).get("Code", "UnknownError")
    msg = exc.response.get("Error", {}).get("Message", str(exc))
    return f"{code}: {msg}"


def probe_aws_connectivity(
    settings: Settings | None = None,
    session: boto3.Session | None = None,
) -> dict[str, Any]:
    """Probe STS identity, S3 reachability, and DynamoDB reachability safely."""
    cfg = settings or get_settings()
    cfg.validate_aws_settings(require_s3_bucket=False)

    report: dict[str, Any] = {
        "region": cfg.aws_region,
        "profile": cfg.aws_profile or "default_chain (IAM Role / Env / Default Profile)",
        "s3_bucket": cfg.s3_backup_bucket or None,
        "credentials_valid": False,
        "account_id": None,
        "caller_arn": None,
        "s3": {"ok": False, "detail": "Not tested"},
        "dynamodb": {"ok": False, "detail": "Not tested"},
        "overall_ok": False,
    }

    try:
        active_session = session or create_boto3_session(cfg)
        sts = get_sts_client(active_session)
        identity = sts.get_caller_identity()
        report["credentials_valid"] = True
        report["account_id"] = identity.get("Account")
        report["caller_arn"] = identity.get("Arn")
    except (NoCredentialsError, PartialCredentialsError) as exc:
        report["s3"]["detail"] = "Skipped: missing AWS credentials."
        report["dynamodb"]["detail"] = "Skipped: missing AWS credentials."
        report["error"] = (
            f"No valid AWS credentials found ({exc}). Configure an AWS CLI profile or attach an IAM role."
        )
        return report
    except ConfigurationError as exc:
        report["error"] = str(exc)
        return report
    except ClientError as exc:
        report["error"] = f"STS authentication failed ({_format_client_error(exc)})."
        return report
    except BotoCoreError as exc:
        report["error"] = f"AWS network/SDK error during STS probe: {exc}"
        return report

    # Probe S3 connectivity
    s3 = get_s3_client(active_session)
    try:
        if cfg.s3_backup_bucket:
            s3.head_bucket(Bucket=cfg.s3_backup_bucket)
            report["s3"] = {
                "ok": True,
                "detail": f"Bucket '{cfg.s3_backup_bucket}' reachable.",
            }
        else:
            resp = s3.list_buckets()
            count = len(resp.get("Buckets", []))
            report["s3"] = {
                "ok": True,
                "detail": f"S3 API reachable ({count} bucket(s) visible). S3_BACKUP_BUCKET not set yet.",
            }
    except ClientError as exc:
        report["s3"] = {"ok": False, "detail": _format_client_error(exc)}
    except BotoCoreError as exc:
        report["s3"] = {"ok": False, "detail": str(exc)}

    # Probe DynamoDB connectivity
    ddb = get_dynamodb_client(active_session)
    try:
        resp = ddb.list_tables(Limit=10)
        tables = resp.get("TableNames", [])
        report["dynamodb"] = {
            "ok": True,
            "detail": f"DynamoDB API reachable in {cfg.aws_region}. Sample tables: {tables}",
        }
    except ClientError as exc:
        report["dynamodb"] = {"ok": False, "detail": _format_client_error(exc)}
    except BotoCoreError as exc:
        report["dynamodb"] = {"ok": False, "detail": str(exc)}

    report["overall_ok"] = (
        report["credentials_valid"] and report["s3"]["ok"] and report["dynamodb"]["ok"]
    )
    return report
