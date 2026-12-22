# IAM Permissions & Security Boundaries

## Core Principle: Least Privilege

No component receives `AdministratorAccess`, wildcard `*:*` permissions, or hardcoded AWS access keys in source code or `.env`. All AWS workloads authenticate via **IAM Roles** (`iam_trust_ec2.json` and `iam_trust_lambda.json`).

## Role-by-Role Permission Matrix

| Role / Component | Policy File | Allowed Actions | Scoped Resource | Explicit Boundary / Rationale |
| :--- | :--- | :--- | :--- | :--- |
| **EC2 Dashboard & API Role** | [iam_ec2_role_policy.json](file:///H:/Projects/AWS/AWS_Antigravity/aws/infrastructure/iam_ec2_role_policy.json) | `dynamodb:*` (data ops only, no `CreateTable`/`DeleteTable`), `s3:ListBucket*`, `GetObject`, `PutObject`, `DeleteObject`, `logs:*` | `table/resilience_*` (+ `/index/*`), source dataset tables, `<bucket>/backups/*`, `/aws/data-resilience/*` | Runs FastAPI dashboard API; `s3:DeleteObject` scoped to `backups/*` for authorized retention purge. |
| **Backup Lambda Role** | [iam_lambda_backup_policy.json](file:///H:/Projects/AWS/AWS_Antigravity/aws/infrastructure/iam_lambda_backup_policy.json) | `dynamodb:Scan/Query/GetItem` on source tables; `Put/Update/Query` on `resilience_datasets`, `resilience_backups`, `resilience_state`, `resilience_audit_logs`; `s3:PutObject/GetObject` | Source tables + `resilience_*` metadata tables + `<bucket>/backups/*` | **Cannot delete source records and has zero `s3:DeleteObject` permission.** |
| **Restore Lambda Role** | [iam_lambda_restore_policy.json](file:///H:/Projects/AWS/AWS_Antigravity/aws/infrastructure/iam_lambda_restore_policy.json) | `s3:GetObject`; `dynamodb:Get/Query/Update` on `resilience_backups`; `BatchWriteItem/Put/Delete/Scan` on `resilience_restore_test_*`, `resilience_state`, `resilience_audit_logs` | `<bucket>/backups/*`, `resilience_restore_test_*` | **Zero access to production dataset tables; cannot overwrite or delete S3 snapshots.** |
| **Validation Lambda Role** | [iam_lambda_validation_policy.json](file:///H:/Projects/AWS/AWS_Antigravity/aws/infrastructure/iam_lambda_validation_policy.json) | `s3:GetObject`; read-only `Scan/Query/GetItem` on `resilience_restore_test_*` and `resilience_datasets`; `PutItem/UpdateItem` on `resilience_recovery_reports`, `resilience_backups`, `resilience_audit_logs` | `<bucket>/backups/*`, `resilience_restore_test_*`, `resilience_recovery_reports` | **Read-only on restore test tables and S3; zero write access to production or test tables.** |
| **EventBridge Scheduler** | Resource policy via `lambda:AddPermission` | `lambda:InvokeFunction` | Backup Lambda ARN (with `SourceArn` condition) | Only invokes the Backup Lambda on schedule. |
