# Retention Policy & Lifecycle Rules

## Local Retention Rules (Module 9)

1. Every dataset defines a configurable `retention_days` policy (default: `30` days).
2. When a backup is created, `retention_expires_at` is recorded as `created_at + retention_days`.
3. `RetentionService.evaluate_retention()` classifies every snapshot as:
   * **Within retention window**
   * **Expired and eligible for controlled deletion**
   * **Protected (latest valid backup)** — **Critical safeguard**: the newest valid snapshot (`status` in `SUCCESS`/`EMPTY` and `checksum_status != MISMATCH`) for each dataset is **never deleted**, even if its `retention_expires_at` has passed.
4. Deletion is never automatic/silent in local mode without user confirmation (`ConfirmModal` in the dashboard or explicit `POST /api/retention/purge` call), and every purge is logged in `resilience_audit_logs`.

## AWS S3 Lifecycle Policy

In AWS mode (`aws/infrastructure/s3_lifecycle_policy.json`):
* Server-side encryption defaults to **SSE-S3 (`AES256`)** to avoid KMS per-request charges.
* S3 Bucket Versioning is enabled so accidental overwrites remain recoverable.
* Lifecycle rules expire noncurrent snapshot versions after the configured window, while `RetentionService` continues to protect the latest valid metadata entry before issuing `s3:DeleteObject`.
