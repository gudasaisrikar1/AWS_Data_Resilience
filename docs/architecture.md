# System Architecture

## Overview

The **Automated Data Resilience, Snapshot Integrity & Recovery Verification Plane** is structured around a **Local-First, AWS-Ready** adapter architecture. Core business logic lives inside `backend/app/services/` and depends only on abstract interfaces (`DatabaseAdapter` and `StorageAdapter`), never on MongoDB or AWS SDK clients directly.

## Layered Architecture

```text
React + Vite + Tailwind Dashboard (frontend/)
                │  REST / JSON (/api/*)
                ▼
FastAPI Router Layer (backend/app/api/routes.py)
                │
                ▼
Domain Services (backend/app/services/)
  ├── DatasetService      (Module 1: classifications, policies, synthetic records)
  ├── BackupService       (Modules 2 & 4: immutable versioned JSON snapshots)
  ├── ChecksumService     (Module 3: chunked SHA-256 generation & verification)
  ├── RestoreService      (Module 5: isolated recovery/test table restoration)
  ├── ValidationService   (Module 6: canonical JSON record-by-record diffing)
  ├── ReportingService    (Module 7: real RTO/RPO measurement & JSON/CSV export)
  ├── SchedulerService    (Module 8: manual & interval-based execution)
  ├── RetentionService    (Module 9: expiry detection & latest-valid protection)
  └── AuditService        (Module 10: structured logs & audit trail)
                │
       ┌────────┴────────┐
       ▼                 ▼
DatabaseAdapter     StorageAdapter
  ├── LOCAL:          ├── LOCAL:
  │   MongoDB         │   Local Filesystem (./backups)
  └── AWS (Stage 3):  └── AWS (Stage 2):
      DynamoDB            Amazon S3 (SSE-S3 + Versioning)
```

## Key Design Decisions

1. **Non-overwriting Snapshot Versioning**: Each backup increments a per-dataset `version` and writes `<dataset>/v<version>_<backup_id>.json`. Previous snapshots are never overwritten during normal backup runs.
2. **Memory-Safe Checksums**: `ChecksumService` computes SHA-256 digests using 64 KB chunked streaming (`StorageAdapter.read_chunks`), avoiding full-file memory buffering for large snapshots.
3. **Production Data Isolation**: `RestoreService` always targets `restore_test_<dataset>` and `MongoDatabaseAdapter.drop_test_collection()` blocks dropping any collection outside `restore_test_` / `test_` prefixes.
4. **Canonical JSON Validation**: `ValidationService` serializes records with sorted keys (`canonicalize`) so key-order differences between database reads never trigger false mismatches.
5. **Measured RTO & RPO Context**: `ReportingService` uses `time.perf_counter()` from restore start through validation completion—never fabricated metrics—and records snapshot age against the dataset's schedule policy.
