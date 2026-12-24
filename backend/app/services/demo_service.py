"""Controlled Hardcoded Demo Dataset & Live Disaster Simulator (works in LOCAL and AWS)."""

from __future__ import annotations

from copy import deepcopy
from typing import Any, Literal

from app.adapters.database.base import DatabaseAdapter
from app.adapters.storage.base import StorageAdapter
from app.core.exceptions import ResilienceError
from app.models.schemas import DatasetCreateRequest, ValidationDiff
from app.services.audit_service import AuditService
from app.services.backup_service import BackupService
from app.services.dataset_service import DATASETS_COLLECTION, DatasetService
from app.services.validation_service import ValidationService
from app.utils.canonical_json import extract_record_id
from app.utils.time_utils import utc_now_iso

# 25 deterministic synthetic customer records so evaluators/clients can visually
# verify exact additions, deletions, corruptions, and 25/25 restorations.
HARDCODED_CUSTOMERS: list[dict[str, Any]] = [
    {"_id": "CUST_001", "customer_id": "CUST_001", "name": "Aarav Sharma", "email": "aarav.sharma@example.com", "tier": "Enterprise", "region": "us-east-1", "account_balance": 14850.00, "status": "ACTIVE"},
    {"_id": "CUST_002", "customer_id": "CUST_002", "name": "Priya Patel", "email": "priya.patel@example.com", "tier": "Pro", "region": "ap-south-1", "account_balance": 6420.50, "status": "ACTIVE"},
    {"_id": "CUST_003", "customer_id": "CUST_003", "name": "Rohan Nair", "email": "rohan.nair@example.com", "tier": "Enterprise", "region": "eu-west-1", "account_balance": 22310.75, "status": "ACTIVE"},
    {"_id": "CUST_004", "customer_id": "CUST_004", "name": "Ananya Verma", "email": "ananya.verma@example.com", "tier": "Standard", "region": "us-west-2", "account_balance": 1950.00, "status": "ACTIVE"},
    {"_id": "CUST_005", "customer_id": "CUST_005", "name": "Vikram Reddy", "email": "vikram.reddy@example.com", "tier": "Enterprise", "region": "us-east-1", "account_balance": 31200.00, "status": "ACTIVE"},
    {"_id": "CUST_006", "customer_id": "CUST_006", "name": "Neha Kulkarni", "email": "neha.kulkarni@example.com", "tier": "Pro", "region": "ap-south-1", "account_balance": 4890.25, "status": "ACTIVE"},
    {"_id": "CUST_007", "customer_id": "CUST_007", "name": "Kabir Iyer", "email": "kabir.iyer@example.com", "tier": "Starter", "region": "eu-west-1", "account_balance": 450.00, "status": "ACTIVE"},
    {"_id": "CUST_008", "customer_id": "CUST_008", "name": "Meera Mehta", "email": "meera.mehta@example.com", "tier": "Pro", "region": "us-east-1", "account_balance": 7820.80, "status": "ACTIVE"},
    {"_id": "CUST_009", "customer_id": "CUST_009", "name": "Arjun Gupta", "email": "arjun.gupta@example.com", "tier": "Enterprise", "region": "us-west-2", "account_balance": 19400.00, "status": "ACTIVE"},
    {"_id": "CUST_010", "customer_id": "CUST_010", "name": "Diya Joshi", "email": "diya.joshi@example.com", "tier": "Standard", "region": "ap-south-1", "account_balance": 2340.10, "status": "ACTIVE"},
    {"_id": "CUST_011", "customer_id": "CUST_011", "name": "Siddharth Rao", "email": "siddharth.rao@example.com", "tier": "Pro", "region": "us-east-1", "account_balance": 5190.00, "status": "ACTIVE"},
    {"_id": "CUST_012", "customer_id": "CUST_012", "name": "Kavya Menon", "email": "kavya.menon@example.com", "tier": "Enterprise", "region": "eu-west-1", "account_balance": 27650.40, "status": "ACTIVE"},
    {"_id": "CUST_013", "customer_id": "CUST_013", "name": "Aditya Singh", "email": "aditya.singh@example.com", "tier": "Standard", "region": "us-west-2", "account_balance": 3100.00, "status": "ACTIVE"},
    {"_id": "CUST_014", "customer_id": "CUST_014", "name": "Ishita Bose", "email": "ishita.bose@example.com", "tier": "Pro", "region": "ap-south-1", "account_balance": 8910.60, "status": "ACTIVE"},
    {"_id": "CUST_015", "customer_id": "CUST_015", "name": "Manav Kapoor", "email": "manav.kapoor@example.com", "tier": "Starter", "region": "us-east-1", "account_balance": 620.00, "status": "ACTIVE"},
    {"_id": "CUST_016", "customer_id": "CUST_016", "name": "Tanvi Deshmukh", "email": "tanvi.deshmukh@example.com", "tier": "Enterprise", "region": "ap-south-1", "account_balance": 41200.00, "status": "ACTIVE"},
    {"_id": "CUST_017", "customer_id": "CUST_017", "name": "Nikhil Bansal", "email": "nikhil.bansal@example.com", "tier": "Pro", "region": "eu-west-1", "account_balance": 5540.30, "status": "ACTIVE"},
    {"_id": "CUST_018", "customer_id": "CUST_018", "name": "Sneha Krishnan", "email": "sneha.krishnan@example.com", "tier": "Standard", "region": "us-west-2", "account_balance": 1780.00, "status": "ACTIVE"},
    {"_id": "CUST_019", "customer_id": "CUST_019", "name": "Varun Malhotra", "email": "varun.malhotra@example.com", "tier": "Enterprise", "region": "us-east-1", "account_balance": 18920.00, "status": "ACTIVE"},
    {"_id": "CUST_020", "customer_id": "CUST_020", "name": "Pooja Chatterjee", "email": "pooja.chatterjee@example.com", "tier": "Pro", "region": "ap-south-1", "account_balance": 6740.90, "status": "ACTIVE"},
    {"_id": "CUST_021", "customer_id": "CUST_021", "name": "Karan Khanna", "email": "karan.khanna@example.com", "tier": "Standard", "region": "eu-west-1", "account_balance": 2890.00, "status": "ACTIVE"},
    {"_id": "CUST_022", "customer_id": "CUST_022", "name": "Rhea Sengupta", "email": "rhea.sengupta@example.com", "tier": "Enterprise", "region": "us-east-1", "account_balance": 35700.00, "status": "ACTIVE"},
    {"_id": "CUST_023", "customer_id": "CUST_023", "name": "Devansh Agarwal", "email": "devansh.agarwal@example.com", "tier": "Starter", "region": "us-west-2", "account_balance": 890.50, "status": "ACTIVE"},
    {"_id": "CUST_024", "customer_id": "CUST_024", "name": "Shruti Hegde", "email": "shruti.hegde@example.com", "tier": "Pro", "region": "ap-south-1", "account_balance": 9310.00, "status": "ACTIVE"},
    {"_id": "CUST_025", "customer_id": "CUST_025", "name": "Yashvardhan Jain", "email": "yash.jain@example.com", "tier": "Enterprise", "region": "us-east-1", "account_balance": 28400.00, "status": "ACTIVE"},
]

HARDCODED_ORDERS: list[dict[str, Any]] = [
    {"_id": f"ORD_{i:03d}", "order_id": f"ORD_{i:03d}", "customer_id": f"CUST_{((i - 1) % 25) + 1:03d}", "amount": round(125.50 * i, 2), "currency": "USD", "status": "COMPLETED" if i % 3 else "PROCESSING"}
    for i in range(1, 16)
]

DEMO_DATASETS: dict[str, list[dict[str, Any]]] = {
    "customers": HARDCODED_CUSTOMERS,
    "orders": HARDCODED_ORDERS,
}


class DemoService:
    """Provides repeatable hardcoded datasets and controlled disaster simulation drills."""

    def __init__(
        self,
        db: DatabaseAdapter,
        storage: StorageAdapter,
        dataset_service: DatasetService,
        backup_service: BackupService,
        audit: AuditService,
    ) -> None:
        self._db = db
        self._storage = storage
        self._datasets = dataset_service
        self._backups = backup_service
        self._audit = audit

    def _clear_demo_collection(self, dataset_name: str) -> None:
        """Delete all existing synthetic rows in a demo dataset before clean re-seeding."""
        if dataset_name not in DEMO_DATASETS:
            raise ResilienceError(
                f"'{dataset_name}' is not a registered hardcoded demo dataset ({list(DEMO_DATASETS)})."
            )
        existing = self._db.get_all_records(dataset_name)
        for rec in existing:
            key = {"_id": rec["_id"]} if "_id" in rec else rec
            self._db.delete_one(dataset_name, key)

    def load_hardcoded_dataset(self, dataset_name: str = "customers") -> dict[str, Any]:
        """Reset a demo dataset cleanly to its full hardcoded synthetic records."""
        if dataset_name not in DEMO_DATASETS:
            raise ResilienceError(
                f"Unsupported demo dataset '{dataset_name}'. Choose from {list(DEMO_DATASETS)}."
            )
        # Ensure dataset metadata exists
        try:
            self._datasets.get_dataset(dataset_name)
        except Exception:
            self._datasets.create_dataset(
                DatasetCreateRequest(
                    dataset_name=dataset_name,
                    description=f"Hardcoded demo {dataset_name} dataset",
                    classification="Critical" if dataset_name == "customers" else "High",
                    backup_frequency="daily",
                    retention_days=30,
                    seed_count=0,
                )
            )

        self._clear_demo_collection(dataset_name)
        records = deepcopy(DEMO_DATASETS[dataset_name])
        inserted = self._db.insert_many(dataset_name, records)
        self._db.update_one(
            DATASETS_COLLECTION,
            {"dataset_name": dataset_name},
            {"record_count": inserted, "updated_at": utc_now_iso()},
        )
        self._audit.record_event(
            event_type="DEMO_DATASET_LOADED",
            severity="INFO",
            dataset=dataset_name,
            message=f"Loaded {inserted} hardcoded synthetic records into '{dataset_name}'.",
            details={"loaded_count": inserted},
        )
        return {"dataset_name": dataset_name, "record_count": inserted}

    def simulate_live_disaster(
        self,
        dataset_name: str = "customers",
        mode: Literal["delete_rows", "corrupt_rows"] = "delete_rows",
        count: int = 5,
    ) -> dict[str, Any]:
        """Intentionally delete or corrupt rows in a synthetic demo dataset for live demos."""
        if dataset_name not in DEMO_DATASETS:
            raise ResilienceError(
                f"Disaster simulation only supports synthetic demo datasets {list(DEMO_DATASETS)}."
            )
        self._datasets.get_dataset(dataset_name)
        rows = self._db.get_all_records(dataset_name)
        rows.sort(key=lambda r: extract_record_id(r))
        if not rows:
            raise ResilienceError(
                f"Dataset '{dataset_name}' is already empty. Load the hardcoded dataset first."
            )

        targets = rows[: max(1, min(count, len(rows)))]
        affected_ids: list[str] = []

        for row in targets:
            rid = extract_record_id(row)
            affected_ids.append(rid)
            key = {"_id": row["_id"]} if "_id" in row else row
            if mode == "delete_rows":
                self._db.delete_one(dataset_name, key)
            else:
                updates: dict[str, Any] = {"status": "CORRUPTED"}
                if "account_balance" in row:
                    updates["account_balance"] = -9999.99
                if "tier" in row:
                    updates["tier"] = "INVALID_TIER"
                if "amount" in row:
                    updates["amount"] = -1.0
                self._db.update_one(dataset_name, key, updates)

        remaining = self._db.count_records(dataset_name)
        self._db.update_one(
            DATASETS_COLLECTION,
            {"dataset_name": dataset_name},
            {"record_count": remaining, "updated_at": utc_now_iso()},
        )
        action_desc = (
            f"Deleted {len(affected_ids)} records ({', '.join(affected_ids)}) from '{dataset_name}'."
            if mode == "delete_rows"
            else f"Corrupted {len(affected_ids)} records ({', '.join(affected_ids)}) in '{dataset_name}'."
        )
        self._audit.record_event(
            event_type="DEMO_DISASTER_SIMULATED",
            severity="WARNING",
            dataset=dataset_name,
            message=action_desc,
            details={"mode": mode, "affected_ids": affected_ids, "remaining_count": remaining},
        )
        return {
            "dataset_name": dataset_name,
            "mode": mode,
            "affected_ids": affected_ids,
            "remaining_count": remaining,
            "message": action_desc,
        }

    def compare_live_against_backup(self, backup_id: str) -> dict[str, Any]:
        """Compare the current live dataset against a clean saved backup snapshot."""
        meta = self._backups.get_backup(backup_id)
        payload = self._backups.read_backup_payload(backup_id, verify_envelope=True)
        expected_records = list(payload.get("records", []))
        live_records = self._db.get_all_records(meta.dataset)
        diff: ValidationDiff = ValidationService.compare_records(expected_records, live_records)
        missing_set = set(diff.missing_record_ids)
        missing_records = [
            rec
            for idx, rec in enumerate(expected_records)
            if extract_record_id(rec, fallback_index=idx) in missing_set
        ][:100]
        return {
            "backup_id": meta.backup_id,
            "backup_version": meta.version,
            "dataset": meta.dataset,
            "backup_count": diff.expected_count,
            "live_count": diff.restored_count,
            "missing_in_live": diff.missing_record_ids,
            "missing_records": missing_records,
            "extra_in_live": diff.additional_record_ids,
            "corrupted_in_live": diff.modified_record_ids,
            "corrupted_details": diff.modified_details,
            "in_sync": diff.validation_status == "PASS",
            "summary": diff.summary,
        }

    def corrupt_backup_file_for_demo(self, backup_id: str) -> dict[str, Any]:
        """Append 1 byte to a snapshot file (Local or S3) to prove SHA-256 tamper detection."""
        meta = self._backups.get_backup(backup_id)
        if not self._storage.exists(meta.storage_key):
            raise ResilienceError(f"Snapshot file for {backup_id} is missing.")
        raw = self._storage.read_bytes(meta.storage_key)
        self._storage.overwrite_bytes_for_demo(meta.storage_key, raw + b" ")
        self._audit.record_event(
            event_type="DEMO_BACKUP_CORRUPTED",
            severity="WARNING",
            dataset=meta.dataset,
            backup_id=meta.backup_id,
            message=(
                f"Simulated 1-byte tampering on snapshot {meta.backup_id}. "
                f"Run SHA-256 Verify or Restore to observe automatic detection."
            ),
        )
        return {
            "backup_id": meta.backup_id,
            "message": (
                f"Tampered with snapshot {meta.backup_id} (+1 trailing byte). "
                f"Verify Checksum or Restore will now report FAIL."
            ),
        }
