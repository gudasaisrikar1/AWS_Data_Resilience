# Automated Data Resilience, Snapshot Integrity & Recovery Verification Plane

A **Local-First, AWS-Ready** cloud resilience platform that automates versioned backups, verifies SHA-256 snapshot integrity, restores snapshots into isolated recovery tables, validates restored records via canonical JSON comparison, and measures real Recovery Time Objective (RTO).

## Implemented Modules : 

1. **Dataset Management** (`backend/app/services/dataset_service.py`) — Multi-dataset registry, classifications (`Critical`/`High`/`Medium`/`Low`), backup frequencies, retention days, and synthetic record seeding.
2. **Backup Engine** (`backend/app/services/backup_service.py`) — Non-overwriting JSON exports, empty-dataset handling, and failure tracking.
3. **Snapshot Integrity** (`backend/app/services/checksum_service.py`) — Chunked SHA-256 hashing and tamper detection (`PASS`/`FAIL`).
4. **Backup Metadata & Versioning** (`backend/app/services/backup_service.py`) — Version numbers, sizes, checksums, storage paths, and retention expiry timestamps.
5. **Restore Engine** (`backend/app/services/restore_service.py`) — Controlled restore exclusively into `restore_test_<dataset>` with duplicate-ID and failure safety.
6. **Recovery Validation** (`backend/app/services/validation_service.py`) — Canonical JSON comparison detecting missing, additional, and modified records.
7. **RTO & Recovery Reporting** (`backend/app/services/reporting_service.py`) — Real elapsed restore + validation timing, RPO age context, and JSON/CSV export.
8. **Backup Scheduler** (`backend/app/services/scheduler_service.py`) — Configurable local schedule polling + manual trigger sharing `BackupService`.
9. **Retention Management** (`backend/app/services/retention_service.py`) — Expiry evaluation and controlled purge protecting each dataset's latest valid backup.
10. **Monitoring & Audit History** (`backend/app/services/audit_service.py`) — Structured rotating file logs (`logs/resilience.log`) and database audit trail.

## Quick Start (Local Mode) :

See [docs/local_setup.md](docs/local_setup.md) for detailed instructions, [docs/architecture.md](docs/architecture.md) for design details, and [docs/aws_deployment.md](docs/aws_deployment.md) for the staged AWS deployment guide.
