"""Abstract database adapter interface for MongoDB (LOCAL) and DynamoDB (AWS)."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any


class DatabaseAdapter(ABC):
    """Contract that all database adapters must implement.

    Business services interact only with this interface so the underlying engine
    can switch from MongoDB (LOCAL) to DynamoDB (AWS) without rewriting logic.
    """

    @abstractmethod
    def ping(self) -> bool:
        """Verify database connectivity."""

    @abstractmethod
    def list_collections(self) -> list[str]:
        """List available collections or tables in the backing database."""

    @abstractmethod
    def get_all_records(self, collection_name: str) -> list[dict[str, Any]]:
        """Read all JSON-serializable records from a collection or table."""

    @abstractmethod
    def count_records(self, collection_name: str) -> int:
        """Return the total number of records in a collection or table."""

    @abstractmethod
    def insert_many(
        self,
        collection_name: str,
        records: list[dict[str, Any]],
    ) -> int:
        """Insert multiple records and return the inserted count."""

    @abstractmethod
    def insert_one(self, collection_name: str, document: dict[str, Any]) -> str:
        """Insert a single document and return its string identifier."""

    @abstractmethod
    def find(
        self,
        collection_name: str,
        query: dict[str, Any] | None = None,
        sort_by: str | None = None,
        descending: bool = True,
        limit: int | None = None,
    ) -> list[dict[str, Any]]:
        """Query documents with optional equality filter, sort, and limit."""

    @abstractmethod
    def find_one(
        self,
        collection_name: str,
        query: dict[str, Any],
    ) -> dict[str, Any] | None:
        """Return the first document matching query, or None."""

    @abstractmethod
    def update_one(
        self,
        collection_name: str,
        query: dict[str, Any],
        updates: dict[str, Any],
        upsert: bool = False,
    ) -> bool:
        """Update fields of the first matching document."""

    @abstractmethod
    def delete_one(self, collection_name: str, query: dict[str, Any]) -> bool:
        """Delete a single matching document (e.g., expired metadata)."""

    @abstractmethod
    def drop_test_collection(self, collection_name: str) -> None:
        """Clear an isolated recovery/test collection.

        Must refuse to drop non-test collections to protect production data.
        """

    def ensure_indexes(self) -> None:
        """Ensure uniqueness constraints and query indexes exist."""
        return None

    def close(self) -> None:
        """Release any open database connections."""
        return None
