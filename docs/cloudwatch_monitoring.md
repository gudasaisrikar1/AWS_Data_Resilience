# CloudWatch Monitoring & Troubleshooting Guide

## 1. What Is Logged

When `APP_MODE=AWS`, `AuditService` emits structured JSON events via `CloudWatchLogShipper` (`backend/app/services/audit_service.py`) to `CLOUDWATCH_LOG_GROUP` (default: `/aws/data-resilience/app`), while AWS Lambdas log automatically to:

* `/aws/lambda/resilience-backup`
* `/aws/lambda/resilience-restore`
* `/aws/lambda/resilience-validation`

### Tracked Operational Events
* `BACKUP_EXECUTED` / `BACKUP_FAILED`
* `RESTORE_EXECUTED` / `RESTORE_FAILED`
* `CHECKSUM_VERIFIED` / `CHECKSUM_FAILED`
* `VALIDATION_PASSED` / `VALIDATION_FAILED`
* `SCHEDULER_RUN`
* `RETENTION_CLEANUP`

### Sensitive Data Protection
`sanitize_log_details()` automatically redacts sensitive keys (`aws_access_key_id`, `aws_secret_access_key`, `api_auth_token`, `password`, `records`, `email`, `phone`). **Full backup contents and customer PII are never written to CloudWatch Logs.**

---

## 2. Recommended CloudWatch Metric Filters & Alarms (Cost-Conscious)

1. **Log Retention**: Set retention on every log group to **7 or 14 days** so CloudWatch storage does not grow indefinitely.
2. **Error Metric Filters**:
   * Filter pattern `{ $.severity = "ERROR" }` on `/aws/data-resilience/app` → metric `ResilienceErrors`.
   * Standard Lambda metrics `Errors` and `Duration` for `resilience-backup`, `resilience-restore`, and `resilience-validation`.
3. **Alarms**: Create a single SNS email alarm when `ResilienceErrors >= 1` or Lambda `Errors >= 1`.

---

## 3. Troubleshooting Quick Reference

| Symptom in Logs / UI | Likely Cause | Fix |
| :--- | :--- | :--- |
| `AccessDeniedException` / `403` | IAM role missing action, bucket prefix `/backups/*`, or GSI `/index/*` ARN | Update role policy from `aws/infrastructure/iam_*.json` |
| `ConditionalCheckFailedException` | Duplicate `backup_id` or `dataset_name` | Expected safety guard; check `idempotency_key` if Lambda retried |
| `CHECKSUM_FAILED` during restore | S3 file altered or corrupt | Do not force restore; select an earlier verified `backup_id` |
| Lambda timeout (`Task timed out`) | Dataset too large for default timeout/memory | Increase Lambda timeout/memory or paginate backup export |
