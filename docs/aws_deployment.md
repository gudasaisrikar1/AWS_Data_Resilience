# Staged AWS Deployment Guide, HTTPS & Rollback

> **Important Free Tier & Cost Notice:** AWS Free Tier eligibility depends on your AWS account age, account offer, selected region, and current pricing. **Never assume a resource is free.** Always check the AWS Free Tier page and AWS Pricing Calculator before provisioning.

---

## Cost-Control Checklist (Complete Before Provisioning)

* [ ] **AWS Budget Alert**: Configure a Zero-Spend or low monthly threshold (e.g., \$1–\$5) AWS Budget with email alerts.
* [ ] **Billing Dashboard**: Review Free Tier usage meter weekly.
* [ ] **No Paid Gateways**: Deploy EC2 in a default public subnet—**avoid NAT Gateways and Application Load Balancers**.
* [ ] **S3 Encryption & Lifecycle**: Use SSE-S3 (`AES256`) and `aws/infrastructure/s3_lifecycle_policy.json`.
* [ ] **CloudWatch Log Retention**: Set log group retention to 7 or 14 days.
* [ ] **Cleanup**: Terminate EC2, delete EventBridge rule + Lambdas, empty all S3 object versions/delete markers (`setup_s3_bucket.py --delete-bucket`), and delete DynamoDB tables (`setup_dynamodb_tables.py --delete-tables`).

---

## Stage-by-Stage Execution Commands

1. **Stage 1–2**: Configure `~/.aws/credentials` profile (`resilience-dev`) and verify `python backend/tests/test_stage2_aws_foundation.py`.
2. **Stage 3 (S3)**: `python aws/infrastructure/setup_s3_bucket.py`
3. **Stage 4 (DynamoDB)**: `python aws/infrastructure/setup_dynamodb_tables.py --billing-mode PAY_PER_REQUEST`
4. **Stages 5–9**: Verified via adapter & workflow integration tests.
5. **Stage 10 (Lambda Packaging)**: `python aws/lambda/package_lambdas.py`
6. **Stage 11 (EventBridge)**: `python aws/infrastructure/setup_eventbridge.py --lambda-arn <BACKUP_LAMBDA_ARN> --schedule "rate(1 day)"`
7. **Stage 12 (IAM)**: Create EC2, Backup Lambda, Restore Lambda, and Validation Lambda roles using `aws/infrastructure/iam_*.json`.
8. **Stage 13 (EC2 Ubuntu)**:
   * Launch an eligible small Ubuntu EC2 instance (`t2.micro` or `t3.micro` depending on region/offer) with the EC2 IAM Instance Profile attached.
   * Security Group inbound rules: port `22` (SSH from **your IP only**), port `80` / `443` (HTTP/HTTPS; do **not** open port `8000` publicly).
   * Set `APP_MODE=AWS` and a strong `API_AUTH_TOKEN=<random-secret>` in `/opt/data-resilience/.env`.
   * Run `bash aws/deployment/deploy_ec2.sh`.
   * **HTTPS & Domain Setup**: Point an `A` record from your domain (or free subdomain) to the EC2 public IP and run `sudo certbot --nginx -d your-domain.example.com`. Let's Encrypt certificates are free; domain registration (e.g., Route 53) carries a yearly domain fee.
9. **Stage 14 (CloudWatch)**: Verify events in `/aws/data-resilience/app` and `/aws/lambda/*` ([cloudwatch_monitoring.md](file:///H:/Projects/AWS/AWS_Antigravity/docs/cloudwatch_monitoring.md)).
10. **Stage 15 (Data Migration)**: Run `python aws/migration/migrate_local_to_aws.py` to copy local MongoDB datasets and verified snapshots without altering local data.

---

## Rollback to LOCAL Mode (Fallback)

Your local MongoDB database and `./backups/` folder are never modified during AWS migration. To switch back at any time:
1. Set `APP_MODE=LOCAL` in `.env` (and clear `API_AUTH_TOKEN` if running locally without headers).
2. Restart FastAPI (`uvicorn app.main:app --reload --host 127.0.0.1 --port 8000`).
