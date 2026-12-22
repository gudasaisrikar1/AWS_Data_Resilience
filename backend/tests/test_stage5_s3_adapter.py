"""Stage 5 tests: S3StorageAdapter upload, download, streaming, versioning, and error handling."""

from __future__ import annotations

import hashlib
import io
import sys
from datetime import datetime, timezone
from pathlib import Path

import boto3
import pytest
from botocore.response import StreamingBody
from botocore.stub import Stubber

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.adapters.storage.local_adapter import LocalStorageAdapter
from app.adapters.storage.s3_adapter import S3StorageAdapter
from app.core.aws_clients import DEFAULT_BOTO_CONFIG
from app.core.config import Settings
from app.core.exceptions import ConfigurationError, StorageError
from app.factory import create_storage_adapter


def _make_stub_s3(monkeypatch):
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    session = boto3.Session(
        aws_access_key_id="DUMMY_STUB_KEY",
        aws_secret_access_key="DUMMY_STUB_SECRET",
        region_name="us-east-1",
    )
    client = session.client("s3", config=DEFAULT_BOTO_CONFIG)
    return client, Stubber(client)


def test_stage5_successful_upload_with_version_id_and_sse(monkeypatch):
    client, stub = _make_stub_s3(monkeypatch)
    adapter = S3StorageAdapter(client, bucket_name="my-resilience-bucket", key_prefix="backups")
    payload = b'{"backup_id":"BKP_001","records":[]}'

    # exists() returns 404 -> then put_object succeeds with VersionId
    stub.add_client_error("head_object", service_error_code="404", http_status_code=404)
    stub.add_response(
        "put_object",
        {"VersionId": "s3Ver001", "ServerSideEncryption": "AES256", "ETag": '"abc123"'},
        {
            "Bucket": "my-resilience-bucket",
            "Key": "backups/customers/BKP_001.json",
            "Body": payload,
            "ContentType": "application/json",
            "ServerSideEncryption": "AES256",
        },
    )

    with stub:
        meta = adapter.save_bytes_with_metadata("customers/BKP_001.json", payload)

    assert meta["location"] == "s3://my-resilience-bucket/backups/customers/BKP_001.json"
    assert meta["version_id"] == "s3Ver001"
    assert meta["sse_algorithm"] == "AES256"
    assert meta["size_bytes"] == len(payload)


def test_stage5_refuses_accidental_overwrite(monkeypatch):
    client, stub = _make_stub_s3(monkeypatch)
    adapter = S3StorageAdapter(client, bucket_name="my-resilience-bucket")

    stub.add_response(
        "head_object",
        {"ContentLength": 20, "VersionId": "s3Ver001"},
        {"Bucket": "my-resilience-bucket", "Key": "backups/customers/BKP_001.json"},
    )

    with stub, pytest.raises(StorageError, match="Refusing to overwrite"):
        adapter.save_bytes("customers/BKP_001.json", b"{}")


def test_stage5_download_and_chunked_sha256_streaming(monkeypatch, tmp_path: Path):
    client, stub = _make_stub_s3(monkeypatch)
    adapter = S3StorageAdapter(client, bucket_name="my-resilience-bucket")
    payload = b'{"records":[{"id":1},{"id":2}]}' * 10
    expected_sha256 = hashlib.sha256(payload).hexdigest()

    stub.add_response(
        "get_object",
        {"Body": StreamingBody(io.BytesIO(payload), len(payload))},
        {"Bucket": "my-resilience-bucket", "Key": "backups/orders/BKP_002.json"},
    )
    stub.add_response(
        "get_object",
        {"Body": StreamingBody(io.BytesIO(payload), len(payload))},
        {"Bucket": "my-resilience-bucket", "Key": "backups/orders/BKP_002.json"},
    )

    with stub:
        raw = adapter.read_bytes("orders/BKP_002.json")
        digest = hashlib.sha256()
        for chunk in adapter.read_chunks("orders/BKP_002.json", chunk_size=32):
            digest.update(chunk)

    assert raw == payload
    assert digest.hexdigest() == expected_sha256


def test_stage5_missing_object_and_permission_denied(monkeypatch):
    client, stub = _make_stub_s3(monkeypatch)
    adapter = S3StorageAdapter(client, bucket_name="my-resilience-bucket")

    # Missing object -> exists() returns False, read_bytes raises StorageError
    stub.add_client_error("head_object", service_error_code="404", http_status_code=404)
    stub.add_client_error("get_object", service_error_code="NoSuchKey", http_status_code=404)

    # AccessDenied -> exists() raises StorageError (never masks permission failures as False)
    stub.add_client_error(
        "head_object",
        service_error_code="AccessDenied",
        service_message="Access Denied",
        http_status_code=403,
    )

    with stub:
        assert adapter.exists("customers/MISSING.json") is False
        with pytest.raises(StorageError, match="not found"):
            adapter.read_bytes("customers/MISSING.json")
        with pytest.raises(StorageError, match="permission denied"):
            adapter.exists("customers/SECRET.json")


def test_stage5_version_retrieval_and_authorized_delete(monkeypatch):
    client, stub = _make_stub_s3(monkeypatch)
    adapter = S3StorageAdapter(client, bucket_name="my-resilience-bucket")
    ts = datetime(2026, 12, 22, 10, 0, tzinfo=timezone.utc)

    stub.add_response(
        "list_object_versions",
        {
            "IsTruncated": False,
            "Versions": [
                {
                    "Key": "backups/customers/BKP_001.json",
                    "VersionId": "v2",
                    "IsLatest": True,
                    "Size": 128,
                    "LastModified": ts,
                }
            ],
        },
        {"Bucket": "my-resilience-bucket", "Prefix": "backups/customers"},
    )
    stub.add_response(
        "head_object",
        {"ContentLength": 128, "VersionId": "v2"},
        {"Bucket": "my-resilience-bucket", "Key": "backups/customers/BKP_001.json"},
    )
    stub.add_response(
        "delete_object",
        {},
        {"Bucket": "my-resilience-bucket", "Key": "backups/customers/BKP_001.json"},
    )

    with pytest.raises(StorageError, match="Unauthorized S3 delete"):
        adapter.delete("customers/BKP_001.json", authorized=False)

    with stub:
        versions = adapter.list_versions("customers")
        assert len(versions) == 1
        assert versions[0]["version_id"] == "v2"
        assert adapter.delete("customers/BKP_001.json", authorized=True) is True


def test_stage5_factory_selects_storage_by_app_mode(monkeypatch, tmp_path: Path):
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    local_cfg = Settings(app_mode="LOCAL", backup_dir=tmp_path / "backups")
    assert isinstance(create_storage_adapter(local_cfg), LocalStorageAdapter)

    aws_missing_bucket = Settings(app_mode="AWS", s3_backup_bucket="")
    with pytest.raises(ConfigurationError, match="S3_BACKUP_BUCKET"):
        create_storage_adapter(aws_missing_bucket)

    aws_cfg = Settings(app_mode="AWS", aws_region="us-east-1", s3_backup_bucket="demo-bkt")
    assert isinstance(create_storage_adapter(aws_cfg), S3StorageAdapter)
