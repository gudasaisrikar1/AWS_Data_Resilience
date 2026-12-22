"""Module 1: Dataset Management service (metadata, classifications, policies, synthetic data)."""

from __future__ import annotations

import random
import uuid
from typing import Any

from app.adapters.database.base import DatabaseAdapter
from app.core.exceptions import DatasetNotFoundError, DuplicateRecordError
from app.models.schemas import (
    FREQUENCY_TO_MINUTES,
    DatasetCreateRequest,
    DatasetMetadata,
    DatasetPolicyUpdateRequest,
)
from app.services.audit_service import AuditService
from app.utils.time_utils import utc_now_iso

DATASETS_COLLECTION = "resilience_datasets"

_FIRST_NAMES = ["Aarav", "Priya", "Rohan", "Ananya", "Vikram", "Neha", "Kabir", "Meera", "Arjun", "Diya"]
_LAST_NAMES = ["Sharma", "Patel", "Nair", "Verma", "Reddy", "Kulkarni", "Iyer", "Mehta", "Gupta", "Joshi"]
_TIERS = ["Enterprise", "Pro", "Standard", "Starter"]
_REGIONS = ["us-east-1", "ap-south-1", "eu-west-1", "us-west-2"]
_CURRENCIES = ["USD", "INR", "EUR"]
_STATUSES = ["ACTIVE", "COMPLETED", "PENDING", "VERIFIED"]


def generate_synthetic_records(dataset_name: str, count: int) -> list[dict[str, Any]]:
    """Generate realistic synthetic records tailored to common dataset types."""
    records: list[dict[str, Any]] = []
    now = utc_now_iso()
    rng = random.Random()

    for _ in range(count):
        token = uuid.uuid4().hex[:8].upper()
        if "customer" in dataset_name:
            first = rng.choice(_FIRST_NAMES)
            last = rng.choice(_LAST_NAMES)
            cid = f"CUST_{token}"
            records.append(
                {
                    "_id": cid,
                    "customer_id": cid,
                    "name": f"{first} {last}",
                    "email": f"{first.lower()}.{last.lower()}.{token.lower()}@example.com",
                    "tier": rng.choice(_TIERS),
                    "region": rng.choice(_REGIONS),
                    "active": True,
                    "created_at": now,
                }
            )
        elif "order" in dataset_name:
            oid = f"ORD_{token}"
            records.append(
                {
                    "_id": oid,
                    "order_id": oid,
                    "customer_id": f"CUST_{rng.randint(1000, 9999)}",
                    "amount": round(rng.uniform(19.99, 2499.99), 2),
                    "currency": rng.choice(_CURRENCIES),
                    "status": rng.choice(_STATUSES),
                    "created_at": now,
                }
            )
        elif "transaction" in dataset_name or "payment" in dataset_name:
            tid = f"TXN_{token}"
            records.append(
                {
                    "_id": tid,
                    "transaction_id": tid,
                    "account_ref": f"ACC_{rng.randint(10000, 99999)}",
                    "amount": round(rng.uniform(5.0, 5000.0), 2),
                    "currency": rng.choice(_CURRENCIES),
                    "payment_method": rng.choice(["CARD", "UPI", "WIRE", "ACH"]),
                    "status": rng.choice(["SETTLED", "AUTHORIZED"]),
                    "created_at": now,
                }
            )
        else:
            rid = f"REC_{token}"
            records.append(
                {
                    "_id": rid,
                    "record_id": rid,
                    "dataset": dataset_name,
                    "label": f"{dataset_name}_item_{token[:4]}",
                    "value": round(rng.uniform(1.0, 1000.0), 2),
                    "status": rng.choice(_STATUSES),
                    "created_at": now,
                }
            )
    return records


class DatasetService:
    """Manages registered datasets, classifications, policies, and synthetic records."""

    def __init__(self, db: DatabaseAdapter, audit: AuditService) -> None:
        self._db = db
        self._audit = audit

    def ensure_default_customers_dataset(self) -> DatasetMetadata:
        """Ensure the baseline 'customers' dataset is registered (and seeded if empty)."""
        existing = self._db.find_one(DATASETS_COLLECTION, {"dataset_name": "customers"})
        if existing is None:
            current_count = self._db.count_records("customers")
            seed_count = 5 if current_count == 0 else 0
            return self.create_dataset(
                DatasetCreateRequest(
                    dataset_name="customers",
                    description="Primary synthetic customer directory",
                    classification="Critical",
                    backup_frequency="hourly",
                    retention_days=30,
                    seed_count=seed_count,
                )
            )
        return self.get_dataset("customers")

    def create_dataset(self, request: DatasetCreateRequest) -> DatasetMetadata:
        """Register a new dataset and optionally populate synthetic records."""
        existing = self._db.find_one(
            DATASETS_COLLECTION, {"dataset_name": request.dataset_name}
        )
        if existing is not None:
            raise DuplicateRecordError(
                f"Dataset '{request.dataset_name}' is already registered."
            )

        now = utc_now_iso()
        interval_minutes = (
            request.schedule_interval_minutes
            if request.schedule_interval_minutes is not None
            else FREQUENCY_TO_MINUTES[request.backup_frequency]
        )

        if request.seed_count > 0:
            records = generate_synthetic_records(request.dataset_name, request.seed_count)
            self._db.insert_many(request.dataset_name, records)

        actual_count = self._db.count_records(request.dataset_name)
        meta = DatasetMetadata(
            dataset_name=request.dataset_name,
            description=request.description,
            classification=request.classification,
            backup_frequency=request.backup_frequency,
            schedule_interval_minutes=interval_minutes,
            retention_days=request.retention_days,
            record_count=actual_count,
            created_at=now,
            updated_at=now,
        )
        self._db.insert_one(DATASETS_COLLECTION, meta.model_dump())
        self._audit.record_event(
            event_type="DATASET_CREATED",
            message=(
                f"Registered dataset '{meta.dataset_name}' "
                f"(classification={meta.classification}, records={actual_count})"
            ),
            dataset=meta.dataset_name,
            details={"classification": meta.classification, "record_count": actual_count},
        )
        return meta

    def list_datasets(self) -> list[DatasetMetadata]:
        """List all registered datasets with refreshed live record counts."""
        docs = self._db.find(DATASETS_COLLECTION, sort_by="dataset_name", descending=False)
        results: list[DatasetMetadata] = []
        for doc in docs:
            clean = {k: v for k, v in doc.items() if k != "_id"}
            meta = DatasetMetadata(**clean)
            live_count = self._db.count_records(meta.dataset_name)
            if live_count != meta.record_count:
                meta.record_count = live_count
                self._db.update_one(
                    DATASETS_COLLECTION,
                    {"dataset_name": meta.dataset_name},
                    {"record_count": live_count},
                )
            results.append(meta)
        return results

    def get_dataset(self, dataset_name: str) -> DatasetMetadata:
        """Fetch a single dataset's metadata and refresh its live record count."""
        doc = self._db.find_one(DATASETS_COLLECTION, {"dataset_name": dataset_name})
        if doc is None:
            raise DatasetNotFoundError(f"Dataset '{dataset_name}' not found.")
        clean = {k: v for k, v in doc.items() if k != "_id"}
        meta = DatasetMetadata(**clean)
        meta.record_count = self._db.count_records(dataset_name)
        return meta

    def update_policy(
        self,
        dataset_name: str,
        request: DatasetPolicyUpdateRequest,
    ) -> DatasetMetadata:
        """Update classification, backup schedule frequency, or retention policy."""
        current = self.get_dataset(dataset_name)
        updates: dict[str, Any] = {"updated_at": utc_now_iso()}
        if request.description is not None:
            updates["description"] = request.description
        if request.classification is not None:
            updates["classification"] = request.classification
        if request.backup_frequency is not None:
            updates["backup_frequency"] = request.backup_frequency
            if request.schedule_interval_minutes is None:
                updates["schedule_interval_minutes"] = FREQUENCY_TO_MINUTES[
                    request.backup_frequency
                ]
        if request.schedule_interval_minutes is not None:
            updates["schedule_interval_minutes"] = request.schedule_interval_minutes
        if request.retention_days is not None:
            updates["retention_days"] = request.retention_days

        self._db.update_one(DATASETS_COLLECTION, {"dataset_name": dataset_name}, updates)
        updated = self.get_dataset(dataset_name)
        self._audit.record_event(
            event_type="POLICY_UPDATED",
            message=(
                f"Updated policy for '{dataset_name}': "
                f"class={updated.classification}, freq={updated.backup_frequency}, "
                f"retention={updated.retention_days}d"
            ),
            dataset=dataset_name,
            details=updates,
        )
        return updated

    def seed_records(self, dataset_name: str, count: int) -> dict[str, Any]:
        """Append synthetic records to an existing dataset."""
        self.get_dataset(dataset_name)
        records = generate_synthetic_records(dataset_name, count)
        inserted = self._db.insert_many(dataset_name, records)
        total = self._db.count_records(dataset_name)
        self._db.update_one(
            DATASETS_COLLECTION,
            {"dataset_name": dataset_name},
            {"record_count": total, "updated_at": utc_now_iso()},
        )
        self._audit.record_event(
            event_type="DATASET_SEEDED",
            message=f"Added {inserted} synthetic records to '{dataset_name}' (total={total})",
            dataset=dataset_name,
            details={"inserted": inserted, "total_records": total},
        )
        return {"dataset_name": dataset_name, "inserted": inserted, "total_records": total}

    def get_records(self, dataset_name: str) -> list[dict[str, Any]]:
        """Read all records from the dataset collection."""
        self.get_dataset(dataset_name)
        return self._db.get_all_records(dataset_name)
