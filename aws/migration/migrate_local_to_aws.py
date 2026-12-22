"""Stage 15: Controlled, non-destructive migration from Local MongoDB/Files to AWS DynamoDB/S3."""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = PROJECT_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.adapters.database.base import DatabaseAdapter  # noqa: E402
from app.adapters.database.dynamodb_adapter import DynamoDBAdapter  # noqa: E402
from app.adapters.database.mongo_adapter import MongoDatabaseAdapter  # noqa: E402
from app.adapters.storage.base import StorageAdapter  # noqa: E402
from app.adapters.storage.local_adapter import LocalStorageAdapter  # noqa: E402
from app.adapters.storage.s3_adapter import S3StorageAdapter  # noqa: E402
from app.core.aws_clients import (  # noqa: E402
    create_boto3_session,
    get_dynamodb_client,
    get_dynamodb_resource,
    get_s3_client,
)
from app.core.config import Settings, get_settings  # noqa: E402
from app.core.exceptions import DuplicateRecordError  # noqa: E402
from app.utils.time_utils import utc_now_iso  # noqa: E402


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def migrate_local_to_aws(
    local_db: DatabaseAdapter,
    local_storage: StorageAdapter,
    aws_db: DatabaseAdapter,
    aws_storage: StorageAdapter,
    migrate_backups: bool = True,
    backup_ids: list[str] | None = None,
    report_path: Path | None = None,
) -> dict[str, Any]:
    """Migrate datasets, metadata, and verified backups from LOCAL to AWS read-only on source.

    - Never modifies or deletes local MongoDB records or local backup files.
    - Verifies SHA-256 of each local backup file BEFORE uploading to S3 (skips corrupt files).
    - Re-verifies SHA-256 by streaming back from S3 after upload.
    - Validates dataset record counts between local DB and DynamoDB.
    """
    started_at = utc_now_iso()
    datasets = local_db.find("resilience_datasets", sort_by="dataset_name", descending=False)

    dataset_results: list[dict[str, Any]] = []
    backup_results: list[dict[str, Any]] = []
    warnings: list[str] = []

    for ds in datasets:
        name = ds["dataset_name"]
        clean_ds = {k: v for k, v in ds.items() if k != "_id"}

        # 1. Migrate dataset metadata
        try:
            aws_db.insert_one("resilience_datasets", clean_ds)
        except DuplicateRecordError:
            aws_db.update_one("resilience_datasets", {"dataset_name": name}, clean_ds)

        # 2. Export & migrate dataset records
        local_records = local_db.get_all_records(name)
        existing_aws_records = {
            r.get("_id") for r in aws_db.get_all_records(name) if r.get("_id") is not None
        }
        to_insert = [r for r in local_records if r.get("_id") not in existing_aws_records]
        inserted_count = aws_db.insert_many(name, to_insert) if to_insert else 0

        aws_total = aws_db.count_records(name)
        local_total = len(local_records)
        counts_match = aws_total == local_total
        if not counts_match:
            warnings.append(
                f"Record count mismatch for '{name}': local={local_total}, aws={aws_total}"
            )

        dataset_results.append(
            {
                "dataset_name": name,
                "local_count": local_total,
                "aws_inserted": inserted_count,
                "aws_total": aws_total,
                "count_verified": counts_match,
            }
        )

    # 3. Optionally migrate selected valid backups
    if migrate_backups:
        all_local_backups = local_db.find("resilience_backups", sort_by="created_at", descending=False)
        selected_set = set(backup_ids) if backup_ids else None

        for bkp in all_local_backups:
            bid = bkp["backup_id"]
            if selected_set is not None and bid not in selected_set:
                continue

            storage_key = bkp.get("storage_key", "")
            expected_sha = bkp.get("checksum", "")

            if bkp.get("status") == "FAILED" or not storage_key or not local_storage.exists(storage_key):
                backup_results.append(
                    {
                        "backup_id": bid,
                        "status": "SKIPPED",
                        "reason": "Failed or missing local backup artifact",
                    }
                )
                continue

            # Pre-upload integrity verification
            local_bytes = local_storage.read_bytes(storage_key)
            local_sha = _sha256_bytes(local_bytes)
            if not expected_sha or local_sha != expected_sha:
                backup_results.append(
                    {
                        "backup_id": bid,
                        "status": "SKIPPED_CORRUPT",
                        "reason": "Local SHA-256 mismatch; refusing to upload corrupted snapshot",
                    }
                )
                warnings.append(f"Skipped corrupt local backup {bid} during migration.")
                continue

            # Upload to S3 (or skip if already uploaded)
            if aws_storage.exists(storage_key):
                s3_meta = aws_storage.get_object_metadata(storage_key)
            else:
                s3_meta = aws_storage.save_bytes_with_metadata(storage_key, local_bytes)

            # Post-upload SHA-256 verification directly from S3 stream
            s3_digest = hashlib.sha256()
            for chunk in aws_storage.read_chunks(storage_key):
                s3_digest.update(chunk)
            s3_sha = s3_digest.hexdigest()

            if s3_sha != expected_sha:
                backup_results.append(
                    {
                        "backup_id": bid,
                        "status": "FAILED_VERIFY",
                        "reason": "Uploaded S3 SHA-256 mismatch",
                    }
                )
                warnings.append(f"Post-upload S3 SHA-256 mismatch for {bid}")
                continue

            migrated_meta = {k: v for k, v in bkp.items() if k != "_id"}
            migrated_meta["storage_location"] = s3_meta["location"]
            migrated_meta["s3_version_id"] = s3_meta.get("version_id")
            try:
                aws_db.insert_one("resilience_backups", migrated_meta)
            except DuplicateRecordError:
                aws_db.update_one("resilience_backups", {"backup_id": bid}, migrated_meta)

            backup_results.append(
                {
                    "backup_id": bid,
                    "dataset": bkp.get("dataset"),
                    "status": "MIGRATED_VERIFIED",
                    "s3_location": s3_meta["location"],
                    "s3_version_id": s3_meta.get("version_id"),
                    "sha256_verified": True,
                }
            )

    report = {
        "started_at": started_at,
        "completed_at": utc_now_iso(),
        "local_source_modified": False,
        "datasets_migrated": dataset_results,
        "backups_processed": backup_results,
        "warnings": warnings,
        "overall_status": "PASS"
        if all(d["count_verified"] for d in dataset_results)
        and not any(b["status"] == "FAILED_VERIFY" for b in backup_results)
        else "WARN_OR_FAIL",
    }

    if report_path is not None:
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")

    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Controlled Local -> AWS migration")
    parser.add_argument("--skip-backups", action="store_true", help="Migrate datasets only")
    parser.add_argument("--backup-ids", nargs="*", default=None, help="Specific backup IDs to migrate")
    args = parser.parse_args()

    cfg: Settings = get_settings()
    cfg.validate_aws_settings(require_s3_bucket=True)

    local_db = MongoDatabaseAdapter(mongo_uri=cfg.mongo_uri, db_name=cfg.mongo_db_name)
    local_storage = LocalStorageAdapter(base_dir=cfg.backup_dir)

    session = create_boto3_session(cfg)
    aws_db = DynamoDBAdapter(
        ddb_resource=get_dynamodb_resource(session),
        ddb_client=get_dynamodb_client(session),
        table_prefix=cfg.dynamodb_table_prefix,
    )
    aws_storage = S3StorageAdapter(
        s3_client=get_s3_client(session),
        bucket_name=cfg.s3_backup_bucket,
        key_prefix=cfg.s3_key_prefix,
    )

    try:
        report_file = cfg.reports_dir / f"migration_report_{utc_now_iso().replace(':', '-')}.json"
        res = migrate_local_to_aws(
            local_db=local_db,
            local_storage=local_storage,
            aws_db=aws_db,
            aws_storage=aws_storage,
            migrate_backups=not args.skip_backups,
            backup_ids=args.backup_ids,
            report_path=report_file,
        )
        print(json.dumps(res, indent=2, default=str))
    finally:
        local_db.close()


if __name__ == "__main__":
    main()
