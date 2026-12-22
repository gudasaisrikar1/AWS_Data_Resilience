# Recovery Limitations & Operational Boundaries

Documenting known recovery constraints is essential for realistic resilience planning:

1. **Snapshot-Time RPO Gap**: Backups represent point-in-time exports. Any writes committed to a production collection *after* the last successful backup and *before* an outage are outside the snapshot and cannot be recovered by this plane alone (reported explicitly as `backup_age_seconds` and `estimated_rpo_window`).
2. **Isolated Test Restoration Only**: `RestoreService` restores strictly into `restore_test_<dataset>` (`resilience_restore_test_<dataset>` in DynamoDB). Cutover back to production requires an explicit operator promotion procedure after validation passes.
3. **No Distributed Transaction Locking**: In local MongoDB mode, reading a large live collection (`get_all_records`) is not wrapped in a multi-collection cluster snapshot lock. Concurrent writes during a backup export may produce point-in-flight ordering differences.
4. **Lambda Execution Timeout & Memory**: AWS Lambda has a maximum execution timeout of 15 minutes and finite memory. Modest synthetic datasets fit comfortably; multi-gigabyte tables would require paginated S3 multipart exports or AWS Glue/ECS tasks instead of single Lambda invocations.
5. **Single-Region Storage**: By default, snapshots live in a single local directory or a single S3 region to avoid cross-region data-transfer charges. Cross-Region Replication (CRR) would be required for regional disaster recovery.
6. **Integrity Check Detects Corruption, Does Not Auto-Heal**: If SHA-256 verification reports `FAIL`, `RestoreService` intentionally aborts rather than loading corrupted data. Recovery must fall back to an earlier verified snapshot version.
