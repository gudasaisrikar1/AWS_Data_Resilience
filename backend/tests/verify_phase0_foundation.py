"""Verification script for Phase 0.5: Config, LocalStorageAdapter, and MongoDatabaseAdapter."""

from __future__ import annotations

import sys
from pathlib import Path

# Allow running directly from project root or backend/
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.config import get_settings
from app.core.exceptions import RestoreSafetyError, StorageError
from app.factory import create_database_adapter, create_storage_adapter


def verify_foundation() -> None:
    settings = get_settings()
    print(f"[OK] Loaded config: APP_MODE={settings.app_mode}, DB={settings.mongo_db_name}")

    # 1. Verify LocalStorageAdapter
    storage = create_storage_adapter(settings)
    test_key = "_verify/foundation_check.json"
    location = storage.save_bytes(test_key, b'{"check": "ok"}')
    assert storage.exists(test_key)
    assert storage.get_size(test_key) == 15
    chunks = b"".join(storage.read_chunks(test_key, chunk_size=4))
    assert chunks == b'{"check": "ok"}'

    # Failure scenario: path traversal must be blocked
    try:
        storage.save_bytes("../escape.txt", b"bad")
        raise AssertionError("Expected StorageError on path traversal!")
    except StorageError:
        print("[OK] Path traversal blocked by LocalStorageAdapter")

    assert storage.delete(test_key) is True
    print(f"[OK] LocalStorageAdapter verified at {location}")

    # 2. Verify MongoDatabaseAdapter
    db = create_database_adapter(settings)
    assert db.ping() is True
    collections = db.list_collections()
    print(f"[OK] Connected to MongoDB '{settings.mongo_db_name}'. Collections: {collections}")

    # Failure scenario: dropping non-test collection must be blocked
    try:
        db.drop_test_collection("customers")
        raise AssertionError("Expected RestoreSafetyError when dropping 'customers'!")
    except RestoreSafetyError:
        print("[OK] Production drop safety guard verified on 'customers'")

    # Non-destructive check on customers collection
    customer_count = db.count_records("customers")
    print(f"[OK] Current 'customers' record count: {customer_count}")
    db.close()


if __name__ == "__main__":
    verify_foundation()
