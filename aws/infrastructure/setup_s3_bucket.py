"""Stage 3: Provision, harden, verify, and safely clean up the S3 backup bucket via Boto3."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from botocore.exceptions import ClientError

PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.aws_clients import create_boto3_session, get_s3_client
from app.core.config import Settings, get_settings
from app.core.exceptions import ConfigurationError

LIFECYCLE_POLICY_PATH = Path(__file__).resolve().parent / "s3_lifecycle_policy.json"


def ensure_s3_bucket(
    s3_client: Any,
    bucket_name: str,
    region: str,
    lifecycle_path: Path = LIFECYCLE_POLICY_PATH,
) -> dict[str, Any]:
    """Create (if needed) and harden the S3 bucket for versioned, encrypted backups."""
    if not bucket_name.strip():
        raise ConfigurationError("Bucket name must not be empty.")

    created = False
    try:
        s3_client.head_bucket(Bucket=bucket_name)
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code", "")
        if code in ("404", "NoSuchBucket", "NotFound"):
            create_kwargs: dict[str, Any] = {"Bucket": bucket_name}
            # us-east-1 must omit LocationConstraint; all other regions require it
            if region != "us-east-1":
                create_kwargs["CreateBucketConfiguration"] = {"LocationConstraint": region}
            s3_client.create_bucket(**create_kwargs)
            created = True
        else:
            raise

    # 1. Block all public access
    s3_client.put_public_access_block(
        Bucket=bucket_name,
        PublicAccessBlockConfiguration={
            "BlockPublicAcls": True,
            "IgnorePublicAcls": True,
            "BlockPublicPolicy": True,
            "RestrictPublicBuckets": True,
        },
    )

    # 2. Enable bucket versioning (tracks S3 VersionIds independently from app backup versions)
    s3_client.put_bucket_versioning(
        Bucket=bucket_name,
        VersioningConfiguration={"Status": "Enabled"},
    )

    # 3. Default SSE-S3 (AES256) server-side encryption (no KMS per-request charges)
    s3_client.put_bucket_encryption(
        Bucket=bucket_name,
        ServerSideEncryptionConfiguration={
            "Rules": [
                {
                    "ApplyServerSideEncryptionByDefault": {"SSEAlgorithm": "AES256"},
                    "BucketKeyEnabled": False,
                }
            ]
        },
    )

    # 4. Lifecycle policy (expire noncurrent versions after 30 days, abort stale multipart uploads)
    lifecycle_cfg = json.loads(lifecycle_path.read_text(encoding="utf-8"))
    s3_client.put_bucket_lifecycle_configuration(
        Bucket=bucket_name,
        LifecycleConfiguration=lifecycle_cfg,
    )

    return {
        "bucket": bucket_name,
        "region": region,
        "created": created,
        "public_access_blocked": True,
        "versioning": "Enabled",
        "encryption": "AES256",
        "lifecycle_rules": len(lifecycle_cfg.get("Rules", [])),
    }


def verify_s3_bucket_roundtrip(s3_client: Any, bucket_name: str) -> dict[str, Any]:
    """Upload a temporary probe object, verify SSE-S3 & VersionId, download, and clean up."""
    test_key = "_stage3_probe/verify.json"
    payload = b'{"stage": 3, "probe": "ok"}'

    put_resp = s3_client.put_object(
        Bucket=bucket_name,
        Key=test_key,
        Body=payload,
        ContentType="application/json",
        ServerSideEncryption="AES256",
    )
    version_id = put_resp.get("VersionId")

    head_resp = s3_client.head_object(Bucket=bucket_name, Key=test_key)
    sse = head_resp.get("ServerSideEncryption")

    get_resp = s3_client.get_object(Bucket=bucket_name, Key=test_key)
    downloaded = get_resp["Body"].read()
    assert downloaded == payload, "Downloaded probe bytes did not match uploaded bytes!"

    # Remove the specific version created by the probe (avoids leaving delete markers behind)
    delete_kwargs: dict[str, Any] = {"Bucket": bucket_name, "Key": test_key}
    if version_id:
        delete_kwargs["VersionId"] = version_id
    s3_client.delete_object(**delete_kwargs)

    return {
        "bucket": bucket_name,
        "roundtrip_ok": True,
        "sse_algorithm": sse,
        "version_id_captured": version_id,
        "probe_cleaned": True,
    }


def empty_and_delete_bucket(s3_client: Any, bucket_name: str) -> dict[str, Any]:
    """Delete all object versions and delete markers, then delete the S3 bucket."""
    paginator = s3_client.get_paginator("list_object_versions")
    deleted_objects = 0

    for page in paginator.paginate(Bucket=bucket_name):
        batch: list[dict[str, str]] = []
        for ver in page.get("Versions", []):
            batch.append({"Key": ver["Key"], "VersionId": ver["VersionId"]})
        for marker in page.get("DeleteMarkers", []):
            batch.append({"Key": marker["Key"], "VersionId": marker["VersionId"]})
        if batch:
            s3_client.delete_objects(Bucket=bucket_name, Delete={"Objects": batch})
            deleted_objects += len(batch)

    s3_client.delete_bucket(Bucket=bucket_name)
    return {"bucket": bucket_name, "deleted_versions_and_markers": deleted_objects, "bucket_deleted": True}


def main() -> None:
    parser = argparse.ArgumentParser(description="Stage 3 S3 bucket setup & verification")
    parser.add_argument("--bucket", default="", help="Target S3 bucket name (defaults to S3_BACKUP_BUCKET)")
    parser.add_argument("--verify-only", action="store_true", help="Only run upload/download roundtrip probe")
    parser.add_argument("--delete-bucket", action="store_true", help="Empty all versions/markers and delete bucket")
    args = parser.parse_args()

    cfg: Settings = get_settings()
    bucket_name = (args.bucket or cfg.s3_backup_bucket).strip()
    if not bucket_name:
        raise SystemExit("ERROR: Provide --bucket <name> or set S3_BACKUP_BUCKET in .env")

    session = create_boto3_session(cfg)
    s3 = get_s3_client(session)

    if args.delete_bucket:
        print(json.dumps(empty_and_delete_bucket(s3, bucket_name), indent=2))
        return

    if not args.verify_only:
        setup_res = ensure_s3_bucket(s3, bucket_name, cfg.aws_region)
        print("SETUP:", json.dumps(setup_res, indent=2))

    verify_res = verify_s3_bucket_roundtrip(s3, bucket_name)
    print("VERIFY:", json.dumps(verify_res, indent=2))


if __name__ == "__main__":
    main()
