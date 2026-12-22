"""Stage 3 tests: S3 bucket hardening, SSE-S3, versioning, and cleanup logic via Stubber."""

from __future__ import annotations

import io
import json
import sys
from pathlib import Path

import boto3
from botocore.response import StreamingBody
from botocore.stub import ANY, Stubber

PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = PROJECT_ROOT / "backend"
INFRA_DIR = PROJECT_ROOT / "aws" / "infrastructure"
for path in (BACKEND_DIR, INFRA_DIR):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

from app.core.aws_clients import DEFAULT_BOTO_CONFIG
from setup_s3_bucket import (
    LIFECYCLE_POLICY_PATH,
    empty_and_delete_bucket,
    ensure_s3_bucket,
    verify_s3_bucket_roundtrip,
)


def _make_s3_client(region: str = "us-east-1"):
    session = boto3.Session(
        aws_access_key_id="DUMMY_STUB_KEY",
        aws_secret_access_key="DUMMY_STUB_SECRET",
        region_name=region,
    )
    return session.client("s3", config=DEFAULT_BOTO_CONFIG)


def test_stage3_create_and_harden_bucket_us_east_1(monkeypatch):
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    s3 = _make_s3_client("us-east-1")
    stub = Stubber(s3)
    lifecycle_cfg = json.loads(LIFECYCLE_POLICY_PATH.read_text(encoding="utf-8"))

    stub.add_client_error("head_bucket", service_error_code="404", http_status_code=404)
    stub.add_response("create_bucket", {}, {"Bucket": "resilience-bkp-demo"})
    stub.add_response(
        "put_public_access_block",
        {},
        {
            "Bucket": "resilience-bkp-demo",
            "PublicAccessBlockConfiguration": {
                "BlockPublicAcls": True,
                "IgnorePublicAcls": True,
                "BlockPublicPolicy": True,
                "RestrictPublicBuckets": True,
            },
        },
    )
    stub.add_response(
        "put_bucket_versioning",
        {},
        {"Bucket": "resilience-bkp-demo", "VersioningConfiguration": {"Status": "Enabled"}},
    )
    stub.add_response(
        "put_bucket_encryption",
        {},
        {
            "Bucket": "resilience-bkp-demo",
            "ServerSideEncryptionConfiguration": {
                "Rules": [
                    {
                        "ApplyServerSideEncryptionByDefault": {"SSEAlgorithm": "AES256"},
                        "BucketKeyEnabled": False,
                    }
                ]
            },
        },
    )
    stub.add_response(
        "put_bucket_lifecycle_configuration",
        {},
        {"Bucket": "resilience-bkp-demo", "LifecycleConfiguration": lifecycle_cfg},
    )

    with stub:
        res = ensure_s3_bucket(s3, "resilience-bkp-demo", "us-east-1")

    assert res["created"] is True
    assert res["public_access_blocked"] is True
    assert res["versioning"] == "Enabled"
    assert res["encryption"] == "AES256"
    assert res["lifecycle_rules"] == 2


def test_stage3_roundtrip_probe_and_versioned_delete(monkeypatch):
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    s3 = _make_s3_client("ap-south-1")
    stub = Stubber(s3)
    raw = b'{"stage": 3, "probe": "ok"}'

    stub.add_response(
        "put_object",
        {"VersionId": "v123"},
        {
            "Bucket": "resilience-bkp-demo",
            "Key": "_stage3_probe/verify.json",
            "Body": raw,
            "ContentType": "application/json",
            "ServerSideEncryption": "AES256",
        },
    )
    stub.add_response(
        "head_object",
        {"ServerSideEncryption": "AES256", "VersionId": "v123"},
        {"Bucket": "resilience-bkp-demo", "Key": "_stage3_probe/verify.json"},
    )
    stub.add_response(
        "get_object",
        {"Body": StreamingBody(io.BytesIO(raw), len(raw))},
        {"Bucket": "resilience-bkp-demo", "Key": "_stage3_probe/verify.json"},
    )
    stub.add_response(
        "delete_object",
        {},
        {"Bucket": "resilience-bkp-demo", "Key": "_stage3_probe/verify.json", "VersionId": "v123"},
    )

    with stub:
        res = verify_s3_bucket_roundtrip(s3, "resilience-bkp-demo")

    assert res["roundtrip_ok"] is True
    assert res["sse_algorithm"] == "AES256"
    assert res["version_id_captured"] == "v123"


def test_stage3_cleanup_empties_versions_and_delete_markers(monkeypatch):
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    s3 = _make_s3_client("us-east-1")
    stub = Stubber(s3)

    stub.add_response(
        "list_object_versions",
        {
            "IsTruncated": False,
            "Versions": [{"Key": "backups/customers/BKP_001.json", "VersionId": "v1"}],
            "DeleteMarkers": [{"Key": "backups/customers/BKP_001.json", "VersionId": "dm1"}],
        },
        {"Bucket": "resilience-bkp-demo"},
    )
    stub.add_response(
        "delete_objects",
        {"Deleted": [{"Key": "backups/customers/BKP_001.json"}]},
        {
            "Bucket": "resilience-bkp-demo",
            "Delete": {
                "Objects": [
                    {"Key": "backups/customers/BKP_001.json", "VersionId": "v1"},
                    {"Key": "backups/customers/BKP_001.json", "VersionId": "dm1"},
                ]
            },
        },
    )
    stub.add_response("delete_bucket", {}, {"Bucket": "resilience-bkp-demo"})

    with stub:
        res = empty_and_delete_bucket(s3, "resilience-bkp-demo")

    assert res["deleted_versions_and_markers"] == 2
    assert res["bucket_deleted"] is True
