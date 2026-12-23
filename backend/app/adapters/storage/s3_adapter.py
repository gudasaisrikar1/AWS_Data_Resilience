"""Amazon S3 implementation of StorageAdapter powered by Boto3."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Iterator

from botocore.exceptions import BotoCoreError, ClientError

from app.adapters.storage.base import StorageAdapter
from app.core.exceptions import StorageError


class S3StorageAdapter(StorageAdapter):
    """Stores immutable versioned backup files in a private Amazon S3 bucket."""

    def __init__(
        self,
        s3_client: Any,
        bucket_name: str,
        key_prefix: str = "backups",
        sse_algorithm: str = "AES256",
    ) -> None:
        if not bucket_name.strip():
            raise StorageError("S3 bucket_name must not be empty.")
        self._s3 = s3_client
        self._bucket = bucket_name.strip()
        self._prefix = key_prefix.strip("/")
        self._sse = sse_algorithm

    def _build_s3_key(self, relative_key: str) -> str:
        """Normalize relative_key and prevent path traversal or empty keys."""
        cleaned = relative_key.replace("\\", "/").strip("/")
        if not cleaned or any(part == ".." for part in cleaned.split("/")):
            raise StorageError(f"Invalid S3 object key: '{relative_key}'")
        if self._prefix and not cleaned.startswith(f"{self._prefix}/"):
            return f"{self._prefix}/{cleaned}"
        return cleaned

    @staticmethod
    def _error_code(exc: ClientError) -> str:
        return str(exc.response.get("Error", {}).get("Code", ""))

    @staticmethod
    def _is_not_found(exc: ClientError) -> bool:
        code = S3StorageAdapter._error_code(exc)
        status = exc.response.get("ResponseMetadata", {}).get("HTTPStatusCode")
        return code in ("404", "NoSuchKey", "NotFound") or status == 404

    def _translate_error(self, action: str, s3_key: str, exc: Exception) -> StorageError:
        if isinstance(exc, ClientError):
            code = self._error_code(exc)
            msg = exc.response.get("Error", {}).get("Message", str(exc))
            if self._is_not_found(exc):
                return StorageError(f"S3 object not found during {action}: s3://{self._bucket}/{s3_key}")
            if code in ("403", "AccessDenied"):
                return StorageError(
                    f"S3 permission denied ({code}) during {action} on s3://{self._bucket}/{s3_key}: {msg}"
                )
            return StorageError(f"S3 {code} during {action} on {s3_key}: {msg}")
        return StorageError(f"S3 SDK/network error during {action} on {s3_key}: {exc}")

    def exists(self, relative_key: str) -> bool:
        """Check whether an S3 object exists via head_object without masking permission errors."""
        s3_key = self._build_s3_key(relative_key)
        try:
            self._s3.head_object(Bucket=self._bucket, Key=s3_key)
            return True
        except ClientError as exc:
            if self._is_not_found(exc):
                return False
            raise self._translate_error("exists", s3_key, exc) from exc
        except BotoCoreError as exc:
            raise self._translate_error("exists", s3_key, exc) from exc

    def save_bytes(
        self,
        relative_key: str,
        data: bytes,
        allow_overwrite: bool = False,
    ) -> str:
        """Upload bytes to S3 with SSE-S3 encryption; never overwrite existing backup IDs."""
        s3_key = self._build_s3_key(relative_key)
        if not allow_overwrite and self.exists(relative_key):
            raise StorageError(
                f"Refusing to overwrite existing backup object at s3://{self._bucket}/{s3_key}"
            )
        try:
            self._s3.put_object(
                Bucket=self._bucket,
                Key=s3_key,
                Body=data,
                ContentType="application/json",
                ServerSideEncryption=self._sse,
            )
            return self.get_location(relative_key)
        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("save_bytes", s3_key, exc) from exc

    def overwrite_bytes_for_demo(self, relative_key: str, data: bytes) -> str:
        """Explicitly overwrite an S3 key for controlled corruption-detection drills.

        Bucket versioning preserves the original clean version as a noncurrent version.
        """
        return self.save_bytes(relative_key, data, allow_overwrite=True)

    def save_bytes_with_metadata(
        self,
        relative_key: str,
        data: bytes,
        allow_overwrite: bool = False,
    ) -> dict[str, Any]:
        """Upload bytes to S3 and return URI, size, and S3 VersionId."""
        s3_key = self._build_s3_key(relative_key)
        if not allow_overwrite and self.exists(relative_key):
            raise StorageError(
                f"Refusing to overwrite existing backup object at s3://{self._bucket}/{s3_key}"
            )
        try:
            resp = self._s3.put_object(
                Bucket=self._bucket,
                Key=s3_key,
                Body=data,
                ContentType="application/json",
                ServerSideEncryption=self._sse,
            )
            return {
                "key": s3_key,
                "location": f"s3://{self._bucket}/{s3_key}",
                "size_bytes": len(data),
                "version_id": resp.get("VersionId"),
                "sse_algorithm": resp.get("ServerSideEncryption", self._sse),
                "etag": (resp.get("ETag") or "").strip('"'),
            }
        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("save_bytes_with_metadata", s3_key, exc) from exc

    def upload_file_from_path(
        self,
        local_path: Path,
        relative_key: str,
        allow_overwrite: bool = False,
    ) -> dict[str, Any]:
        """Upload a local file using Boto3 upload_file() and fetch S3 VersionId via head_object()."""
        s3_key = self._build_s3_key(relative_key)
        if not local_path.is_file():
            raise StorageError(f"Local source file not found: {local_path}")
        if not allow_overwrite and self.exists(relative_key):
            raise StorageError(
                f"Refusing to overwrite existing backup object at s3://{self._bucket}/{s3_key}"
            )
        try:
            self._s3.upload_file(
                str(local_path),
                self._bucket,
                s3_key,
                ExtraArgs={
                    "ContentType": "application/json",
                    "ServerSideEncryption": self._sse,
                },
            )
            return self.get_object_metadata(relative_key)
        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("upload_file", s3_key, exc) from exc

    def download_file_to_path(self, relative_key: str, destination_path: Path) -> Path:
        """Download an S3 backup object to a local file using Boto3 download_file()."""
        s3_key = self._build_s3_key(relative_key)
        destination_path.parent.mkdir(parents=True, exist_ok=True)
        try:
            self._s3.download_file(self._bucket, s3_key, str(destination_path))
            return destination_path
        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("download_file", s3_key, exc) from exc

    def read_bytes(self, relative_key: str) -> bytes:
        """Read entire object bytes from S3."""
        s3_key = self._build_s3_key(relative_key)
        try:
            resp = self._s3.get_object(Bucket=self._bucket, Key=s3_key)
            return bytes(resp["Body"].read())
        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("read_bytes", s3_key, exc) from exc

    def read_chunks(
        self,
        relative_key: str,
        chunk_size: int = 65536,
    ) -> Iterator[bytes]:
        """Stream S3 object bytes in chunks so SHA-256 hashing avoids loading huge files into RAM."""
        s3_key = self._build_s3_key(relative_key)
        try:
            resp = self._s3.get_object(Bucket=self._bucket, Key=s3_key)
            body = resp["Body"]
            try:
                for chunk in body.iter_chunks(chunk_size=chunk_size):
                    if chunk:
                        yield bytes(chunk)
            finally:
                body.close()
        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("read_chunks", s3_key, exc) from exc

    def get_object_metadata(self, relative_key: str) -> dict[str, Any]:
        """Retrieve S3 head_object metadata including ContentLength and VersionId."""
        s3_key = self._build_s3_key(relative_key)
        try:
            head = self._s3.head_object(Bucket=self._bucket, Key=s3_key)
            return {
                "key": s3_key,
                "location": f"s3://{self._bucket}/{s3_key}",
                "size_bytes": int(head.get("ContentLength", 0)),
                "version_id": head.get("VersionId"),
                "sse_algorithm": head.get("ServerSideEncryption"),
                "etag": (head.get("ETag") or "").strip('"'),
                "last_modified": head["LastModified"].isoformat()
                if head.get("LastModified")
                else None,
            }
        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("get_object_metadata", s3_key, exc) from exc

    def get_size(self, relative_key: str) -> int:
        """Return S3 object byte size via head_object()."""
        return int(self.get_object_metadata(relative_key)["size_bytes"])

    def list_versions(self, prefix: str = "") -> list[dict[str, Any]]:
        """List S3 object versions under the configured backup prefix."""
        effective_prefix = self._build_s3_key(prefix) if prefix.strip("/") else self._prefix
        try:
            paginator = self._s3.get_paginator("list_object_versions")
            versions: list[dict[str, Any]] = []
            for page in paginator.paginate(Bucket=self._bucket, Prefix=effective_prefix):
                for item in page.get("Versions", []):
                    versions.append(
                        {
                            "key": item["Key"],
                            "version_id": item.get("VersionId"),
                            "is_latest": bool(item.get("IsLatest", False)),
                            "size_bytes": int(item.get("Size", 0)),
                            "last_modified": item["LastModified"].isoformat()
                            if item.get("LastModified")
                            else None,
                        }
                    )
            return versions
        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("list_versions", effective_prefix, exc) from exc

    def delete(
        self,
        relative_key: str,
        authorized: bool = True,
        version_id: str | None = None,
    ) -> bool:
        """Delete an S3 object (only when explicitly authorized by retention logic)."""
        if not authorized:
            raise StorageError("Unauthorized S3 delete attempt blocked.")
        s3_key = self._build_s3_key(relative_key)
        try:
            if not self.exists(relative_key) and version_id is None:
                return False
            kwargs: dict[str, Any] = {"Bucket": self._bucket, "Key": s3_key}
            if version_id:
                kwargs["VersionId"] = version_id
            self._s3.delete_object(**kwargs)
            return True
        except StorageError:
            raise
        except (ClientError, BotoCoreError) as exc:
            raise self._translate_error("delete", s3_key, exc) from exc

    def get_location(self, relative_key: str) -> str:
        """Return the S3 URI for relative_key."""
        s3_key = self._build_s3_key(relative_key)
        return f"s3://{self._bucket}/{s3_key}"
