"""Canonical JSON serialization and record identifier helpers."""

from __future__ import annotations

import json
from typing import Any

ID_CANDIDATE_KEYS = (
    "record_id",
    "customer_id",
    "order_id",
    "transaction_id",
    "id",
    "_id",
)


def canonicalize(data: Any) -> str:
    """Serialize any JSON-compatible object deterministically with sorted keys."""
    return json.dumps(
        data,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        default=str,
    )


def extract_record_id(record: dict[str, Any], fallback_index: int | None = None) -> str:
    """Extract a stable logical identifier from a record."""
    for key in ID_CANDIDATE_KEYS:
        value = record.get(key)
        if value is not None and str(value).strip() != "":
            return str(value)
    if fallback_index is not None:
        return f"__row_{fallback_index}"
    return canonicalize(record)
