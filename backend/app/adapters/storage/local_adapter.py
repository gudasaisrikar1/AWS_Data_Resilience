"""Local filesystem implementation of StorageAdapter for LOCAL development."""

from __future__ import annotations

from pathlib import Path
from typing import Iterator

from app.adapters.storage.base import StorageAdapter
from app.core.exceptions import StorageError


class LocalStorageAdapter(StorageAdapter):
    """Stores backup artifacts safely under a configured local base directory."""

    def __init__(self, base_dir: Path) -> None:
        self._base_dir = base_dir.resolve()
        self._base_dir.mkdir(parents=True, exist_ok=True)

    def _resolve_safe_path(self, relative_key: str) -> Path:
        """Resolve relative_key inside base_dir while blocking path traversal."""
        cleaned = relative_key.lstrip("/\\")
        if not cleaned:
            raise StorageError("Storage key must not be empty.")
        target = (self._base_dir / cleaned).resolve()
        if self._base_dir not in target.parents and target != self._base_dir:
            raise StorageError(
                f"Unsafe storage key '{relative_key}' resolves outside '{self._base_dir}'."
            )
        return target

    def save_bytes(self, relative_key: str, data: bytes) -> str:
        """Write bytes to disk, creating intermediate directories as needed."""
        target = self._resolve_safe_path(relative_key)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return str(target)

    def read_bytes(self, relative_key: str) -> bytes:
        """Read entire file contents from disk."""
        target = self._resolve_safe_path(relative_key)
        if not target.is_file():
            raise StorageError(f"Backup file not found: {target}")
        return target.read_bytes()

    def read_chunks(
        self,
        relative_key: str,
        chunk_size: int = 65536,
    ) -> Iterator[bytes]:
        """Stream file contents in chunks without loading large backups into RAM."""
        target = self._resolve_safe_path(relative_key)
        if not target.is_file():
            raise StorageError(f"Backup file not found: {target}")
        with target.open("rb") as handle:
            while chunk := handle.read(chunk_size):
                yield chunk

    def exists(self, relative_key: str) -> bool:
        """Check whether the file exists on disk."""
        target = self._resolve_safe_path(relative_key)
        return target.is_file()

    def get_size(self, relative_key: str) -> int:
        """Return file size in bytes."""
        target = self._resolve_safe_path(relative_key)
        if not target.is_file():
            raise StorageError(f"Backup file not found: {target}")
        return target.stat().st_size

    def delete(self, relative_key: str) -> bool:
        """Delete file if present."""
        target = self._resolve_safe_path(relative_key)
        if target.is_file():
            target.unlink()
            return True
        return False

    def get_location(self, relative_key: str) -> str:
        """Return the resolved local filesystem path."""
        return str(self._resolve_safe_path(relative_key))
