"""Abstract storage adapter interface for Local Filesystem (LOCAL) and S3 (AWS)."""

from __future__ import annotations

from abc import ABC, abstractmethod
from pathlib import Path
from typing import Any, Iterator


class StorageAdapter(ABC):
    """Contract for reading, writing, and streaming backup files."""

    @abstractmethod
    def save_bytes(self, relative_key: str, data: bytes) -> str:
        """Persist bytes at relative_key and return its storage location URI/path."""

    @abstractmethod
    def read_bytes(self, relative_key: str) -> bytes:
        """Read entire object bytes from relative_key."""

    @abstractmethod
    def read_chunks(
        self,
        relative_key: str,
        chunk_size: int = 65536,
    ) -> Iterator[bytes]:
        """Yield file contents in fixed-size chunks for memory-safe hashing."""

    @abstractmethod
    def exists(self, relative_key: str) -> bool:
        """Return True if relative_key exists in storage."""

    @abstractmethod
    def get_size(self, relative_key: str) -> int:
        """Return object size in bytes."""

    @abstractmethod
    def delete(self, relative_key: str) -> bool:
        """Delete an object from storage; return True if deleted."""

    @abstractmethod
    def get_location(self, relative_key: str) -> str:
        """Return the resolved path or URI for relative_key."""

    def get_object_metadata(self, relative_key: str) -> dict[str, Any]:
        """Return storage metadata (location, size_bytes, version_id, etc.)."""
        return {
            "key": relative_key,
            "location": self.get_location(relative_key),
            "size_bytes": self.get_size(relative_key),
            "version_id": None,
        }

    def save_bytes_with_metadata(self, relative_key: str, data: bytes) -> dict[str, Any]:
        """Persist bytes and return storage location plus provider metadata."""
        location = self.save_bytes(relative_key, data)
        meta = self.get_object_metadata(relative_key)
        meta["location"] = location
        return meta

    def overwrite_bytes_for_demo(self, relative_key: str, data: bytes) -> str:
        """Explicitly overwrite an existing artifact for controlled corruption demos."""
        return self.save_bytes(relative_key, data)

    def upload_file_from_path(self, local_path: Path, relative_key: str) -> dict[str, Any]:
        """Upload a local file to storage and return location + metadata."""
        return self.save_bytes_with_metadata(relative_key, local_path.read_bytes())

    def download_file_to_path(self, relative_key: str, destination_path: Path) -> Path:
        """Download an object to a local file path."""
        destination_path.parent.mkdir(parents=True, exist_ok=True)
        destination_path.write_bytes(self.read_bytes(relative_key))
        return destination_path

    def list_versions(self, prefix: str = "") -> list[dict[str, Any]]:
        """List provider-level object versions if supported by the storage backend."""
        return []
