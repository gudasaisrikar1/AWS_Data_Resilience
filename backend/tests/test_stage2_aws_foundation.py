"""Stage 2 tests: Boto3 session factory, AWS settings validation, and connectivity probes."""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import boto3
import pytest
from botocore.exceptions import NoCredentialsError
from botocore.stub import Stubber

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.aws_clients import (
    DEFAULT_BOTO_CONFIG,
    create_boto3_session,
    probe_aws_connectivity,
)
from app.core.config import Settings, get_settings
from app.core.exceptions import ConfigurationError


def test_stage2_local_mode_needs_zero_aws_credentials(tmp_path: Path):
    cfg = Settings(
        app_mode="LOCAL",
        backup_dir=tmp_path / "backups",
        reports_dir=tmp_path / "reports",
        local_data_dir=tmp_path / "local_data",
        log_dir=tmp_path / "logs",
    )
    assert cfg.app_mode == "LOCAL"
    assert cfg.aws_region == "us-east-1"


def test_stage2_missing_aws_configuration_rejected():
    with pytest.raises(ConfigurationError, match="AWS_REGION"):
        Settings(app_mode="AWS", aws_region="  ").validate_aws_settings()

    with pytest.raises(ConfigurationError, match="S3_BACKUP_BUCKET"):
        Settings(app_mode="AWS", aws_region="us-east-1", s3_backup_bucket="").validate_aws_settings(
            require_s3_bucket=True
        )

    with pytest.raises(ConfigurationError, match="DYNAMODB_TABLE_PREFIX"):
        Settings(app_mode="AWS", dynamodb_table_prefix="").validate_aws_settings()


def test_stage2_invalid_aws_profile_raises_configuration_error():
    cfg = Settings(app_mode="AWS", aws_region="us-east-1", aws_profile="nonexistent_profile_xyz")
    with pytest.raises(ConfigurationError, match="was not found"):
        create_boto3_session(cfg)


def test_stage2_empty_aws_profile_env_does_not_fail_session_creation(monkeypatch):
    monkeypatch.setenv("AWS_PROFILE", "")
    cfg = Settings(app_mode="AWS", aws_region="us-east-1", aws_profile="")
    session = create_boto3_session(cfg)
    assert session.region_name == "us-east-1"
    assert "AWS_PROFILE" not in os.environ


def test_stage2_missing_credentials_handled_cleanly():
    cfg = Settings(app_mode="AWS", aws_region="us-east-1")

    class _NoCredsSession:
        def client(self, *_args, **_kwargs):
            class _FakeSTS:
                def get_caller_identity(self):
                    raise NoCredentialsError()

            return _FakeSTS()

    result = probe_aws_connectivity(cfg, session=_NoCredsSession())  # type: ignore[arg-type]
    assert result["credentials_valid"] is False
    assert result["overall_ok"] is False
    assert "No valid AWS credentials found" in result["error"]


def test_stage2_stubbed_s3_dynamodb_connectivity_and_permission_error(monkeypatch):
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    cfg = Settings(
        app_mode="AWS",
        aws_region="ap-south-1",
        s3_backup_bucket="demo-resilience-bucket",
    )
    session = boto3.Session(
        aws_access_key_id="DUMMY_STUB_KEY",
        aws_secret_access_key="DUMMY_STUB_SECRET",
        region_name=cfg.aws_region,
    )

    sts = session.client("sts", config=DEFAULT_BOTO_CONFIG)
    s3 = session.client("s3", config=DEFAULT_BOTO_CONFIG)
    ddb = session.client("dynamodb", config=DEFAULT_BOTO_CONFIG)

    sts_stub = Stubber(sts)
    s3_stub = Stubber(s3)
    ddb_stub = Stubber(ddb)

    sts_stub.add_response(
        "get_caller_identity",
        {"UserId": "AIDAEXAMPLE", "Account": "123456789012", "Arn": "arn:aws:iam::123456789012:user/dev"},
    )
    s3_stub.add_response("head_bucket", {}, {"Bucket": "demo-resilience-bucket"})
    ddb_stub.add_response("list_tables", {"TableNames": ["resilience_datasets"]}, {"Limit": 10})

    class _StubSession:
        def client(self, service_name, **_kwargs):
            return {"sts": sts, "s3": s3, "dynamodb": ddb}[service_name]

    with sts_stub, s3_stub, ddb_stub:
        ok_res = probe_aws_connectivity(cfg, session=_StubSession())  # type: ignore[arg-type]

    assert ok_res["overall_ok"] is True
    assert ok_res["region"] == "ap-south-1"
    assert ok_res["account_id"] == "123456789012"
    assert ok_res["s3"]["ok"] is True
    assert ok_res["dynamodb"]["ok"] is True

    # Test S3 AccessDenied permission failure handling
    sts_stub2 = Stubber(sts)
    s3_stub2 = Stubber(s3)
    ddb_stub2 = Stubber(ddb)
    sts_stub2.add_response(
        "get_caller_identity",
        {"UserId": "AIDAEXAMPLE", "Account": "123456789012", "Arn": "arn:aws:iam::123456789012:user/dev"},
    )
    s3_stub2.add_client_error("head_bucket", service_error_code="AccessDenied", service_message="Access Denied")
    ddb_stub2.add_response("list_tables", {"TableNames": []}, {"Limit": 10})

    with sts_stub2, s3_stub2, ddb_stub2:
        denied_res = probe_aws_connectivity(cfg, session=_StubSession())  # type: ignore[arg-type]

    assert denied_res["credentials_valid"] is True
    assert denied_res["s3"]["ok"] is False
    assert "AccessDenied" in denied_res["s3"]["detail"]
    assert denied_res["dynamodb"]["ok"] is True
    assert denied_res["overall_ok"] is False


if __name__ == "__main__":
    print(json.dumps(probe_aws_connectivity(get_settings()), indent=2))
