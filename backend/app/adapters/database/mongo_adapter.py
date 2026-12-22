"""PyMongo implementation of DatabaseAdapter for LOCAL development."""

from __future__ import annotations

from copy import deepcopy
from datetime import datetime
from typing import Any

from bson import ObjectId
from pymongo import ASCENDING, DESCENDING, MongoClient
from pymongo.errors import BulkWriteError, DuplicateKeyError, PyMongoError

from app.adapters.database.base import DatabaseAdapter
from app.core.exceptions import (
    DatabaseConnectionError,
    DuplicateRecordError,
    RestoreSafetyError,
)

SAFE_TEST_PREFIXES = ("restore_test_", "test_")


def _normalize_value(value: Any) -> Any:
    """Convert BSON/Python objects into JSON-serializable primitives."""
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, list):
        return [_normalize_value(item) for item in value]
    if isinstance(value, dict):
        return {str(k): _normalize_value(v) for k, v in value.items()}
    return value


def _normalize_doc(doc: dict[str, Any]) -> dict[str, Any]:
    """Normalize a MongoDB document into a clean dictionary."""
    return {str(k): _normalize_value(v) for k, v in doc.items()}


class MongoDatabaseAdapter(DatabaseAdapter):
    """MongoDB Community Server adapter powered by PyMongo."""

    def __init__(
        self,
        mongo_uri: str,
        db_name: str,
        timeout_ms: int = 3000,
    ) -> None:
        self._mongo_uri = mongo_uri
        self._db_name = db_name
        self._client: MongoClient[dict[str, Any]] = MongoClient(
            mongo_uri,
            serverSelectionTimeoutMS=timeout_ms,
        )
        self._db = self._client[db_name]

    def ping(self) -> bool:
        """Verify MongoDB server reachability."""
        try:
            self._client.admin.command("ping")
            return True
        except PyMongoError as exc:
            raise DatabaseConnectionError(
                f"Cannot connect to MongoDB at {self._mongo_uri}: {exc}"
            ) from exc

    def list_collections(self) -> list[str]:
        """List all collection names in the configured MongoDB database."""
        try:
            return sorted(self._db.list_collection_names())
        except PyMongoError as exc:
            raise DatabaseConnectionError(f"Failed to list collections: {exc}") from exc

    def get_all_records(self, collection_name: str) -> list[dict[str, Any]]:
        """Return all documents from the collection as JSON-safe dicts."""
        try:
            cursor = self._db[collection_name].find({})
            return [_normalize_doc(doc) for doc in cursor]
        except PyMongoError as exc:
            raise DatabaseConnectionError(
                f"Failed to read records from '{collection_name}': {exc}"
            ) from exc

    def count_records(self, collection_name: str) -> int:
        """Count documents in the given collection."""
        try:
            return self._db[collection_name].count_documents({})
        except PyMongoError as exc:
            raise DatabaseConnectionError(
                f"Failed to count records in '{collection_name}': {exc}"
            ) from exc

    def insert_many(
        self,
        collection_name: str,
        records: list[dict[str, Any]],
    ) -> int:
        """Insert multiple documents; raises DuplicateRecordError on duplicate _id."""
        if not records:
            return 0
        payload = [deepcopy(record) for record in records]
        try:
            result = self._db[collection_name].insert_many(payload, ordered=True)
            return len(result.inserted_ids)
        except (BulkWriteError, DuplicateKeyError) as exc:
            raise DuplicateRecordError(
                f"Duplicate record detected while inserting into '{collection_name}': {exc}"
            ) from exc
        except PyMongoError as exc:
            raise DatabaseConnectionError(
                f"Failed to insert records into '{collection_name}': {exc}"
            ) from exc

    def insert_one(self, collection_name: str, document: dict[str, Any]) -> str:
        """Insert a single document and return its _id as a string."""
        payload = deepcopy(document)
        try:
            result = self._db[collection_name].insert_one(payload)
            return str(result.inserted_id)
        except DuplicateKeyError as exc:
            raise DuplicateRecordError(
                f"Duplicate document in '{collection_name}': {exc}"
            ) from exc
        except PyMongoError as exc:
            raise DatabaseConnectionError(
                f"Failed to insert document into '{collection_name}': {exc}"
            ) from exc

    def find(
        self,
        collection_name: str,
        query: dict[str, Any] | None = None,
        sort_by: str | None = None,
        descending: bool = True,
        limit: int | None = None,
    ) -> list[dict[str, Any]]:
        """Query documents with optional filter, sorting, and limit."""
        try:
            cursor = self._db[collection_name].find(query or {})
            if sort_by:
                direction = DESCENDING if descending else ASCENDING
                cursor = cursor.sort(sort_by, direction)
            if limit is not None and limit > 0:
                cursor = cursor.limit(limit)
            return [_normalize_doc(doc) for doc in cursor]
        except PyMongoError as exc:
            raise DatabaseConnectionError(
                f"Failed to query '{collection_name}': {exc}"
            ) from exc

    def find_one(
        self,
        collection_name: str,
        query: dict[str, Any],
    ) -> dict[str, Any] | None:
        """Return a single matching document or None."""
        try:
            doc = self._db[collection_name].find_one(query)
            return _normalize_doc(doc) if doc is not None else None
        except PyMongoError as exc:
            raise DatabaseConnectionError(
                f"Failed to query '{collection_name}': {exc}"
            ) from exc

    def update_one(
        self,
        collection_name: str,
        query: dict[str, Any],
        updates: dict[str, Any],
        upsert: bool = False,
    ) -> bool:
        """Update fields on the first matching document."""
        try:
            result = self._db[collection_name].update_one(
                query,
                {"$set": deepcopy(updates)},
                upsert=upsert,
            )
            return result.matched_count > 0 or result.upserted_id is not None
        except PyMongoError as exc:
            raise DatabaseConnectionError(
                f"Failed to update '{collection_name}': {exc}"
            ) from exc

    def delete_one(self, collection_name: str, query: dict[str, Any]) -> bool:
        """Delete a single matching document."""
        try:
            result = self._db[collection_name].delete_one(query)
            return result.deleted_count > 0
        except PyMongoError as exc:
            raise DatabaseConnectionError(
                f"Failed to delete from '{collection_name}': {exc}"
            ) from exc

    def drop_test_collection(self, collection_name: str) -> None:
        """Drop only isolated recovery/test collections."""
        if not collection_name.startswith(SAFE_TEST_PREFIXES):
            raise RestoreSafetyError(
                f"Refusing to drop non-test collection '{collection_name}'. "
                f"Only collections prefixed with {SAFE_TEST_PREFIXES} may be dropped."
            )
        try:
            self._db[collection_name].drop()
        except PyMongoError as exc:
            raise DatabaseConnectionError(
                f"Failed to drop test collection '{collection_name}': {exc}"
            ) from exc

    def ensure_indexes(self) -> None:
        """Create unique constraints and query indexes across system collections."""
        try:
            self._db["resilience_datasets"].create_index("dataset_name", unique=True)
            self._db["resilience_backups"].create_index("backup_id", unique=True)
            self._db["resilience_backups"].create_index(
                [("dataset", ASCENDING), ("version", DESCENDING)],
                unique=True,
            )
            self._db["resilience_recovery_reports"].create_index("report_id", unique=True)
            self._db["resilience_scheduler_state"].create_index("scheduler_id", unique=True)
            self._db["resilience_restore_sessions"].create_index("backup_id", unique=True)
            self._db["resilience_audit_logs"].create_index([("timestamp", DESCENDING)])
        except PyMongoError as exc:
            raise DatabaseConnectionError(f"Failed to create database indexes: {exc}") from exc

    def close(self) -> None:
        """Close the underlying MongoClient connection pool."""
        self._client.close()
