# AWS Go-Live Runbook (ap-south-1)

These are the remaining steps to take the Resilience Plane live on account `192274357274` in
`ap-south-1`. Everything stays inside the Free Tier if you follow the notes. Run the PowerShell
commands from the project root (`H:\Projects\AWS\AWS_Antigravity`) on a machine where the AWS CLI
is set up with an admin or deployer profile. Each step also lists the Console equivalent.

---

## Step 1: Re-upload the fixed backup Lambda

`aws/lambda/dist/backup_lambda.zip` was rebuilt after the `bson` lazy-import fix in
`backend/app/factory.py`. Optionally rebuild it first so it matches the latest source:

```powershell
python aws/lambda/package_lambdas.py
```

### Upload

```powershell
aws lambda update-function-code --function-name resilience-backup --zip-file fileb://aws/lambda/dist/backup_lambda.zip --region ap-south-1
```

Console: **Lambda → resilience-backup → Code → Upload from → .zip file**, then pick the zip.

### Check the configuration (one time)

The default 3-second timeout is too short for an S3 + DynamoDB backup.

```powershell
aws lambda update-function-configuration --function-name resilience-backup --region ap-south-1 --timeout 60 --memory-size 256 --handler backup_handler.lambda_handler --layers arn:aws:lambda:ap-south-1:192274357274:layer:resilience-python313-deps:1 --environment "Variables={APP_MODE=AWS,S3_BACKUP_BUCKET=resilience-backups-gcet-2026,S3_KEY_PREFIX=backups,DYNAMODB_TABLE_PREFIX=resilience_,CLOUDWATCH_LOG_GROUP=/aws/data-resilience/app}"
```

* Do not set `AWS_REGION`. Lambda sets it itself and refuses it as a custom variable.
* If you published the layer more than once, replace `:1` with the latest version number
  (**Lambda → Layers → resilience-python313-deps**).
* Leave `AWS_PROFILE` unset. The function uses `ResilienceBackupLambdaRole`.

### Test with `{ "force": false }`

```powershell
'{ "force": false }' | Set-Content -Encoding ascii payload.json
aws lambda invoke --function-name resilience-backup --region ap-south-1 --cli-binary-format raw-in-base64-out --payload fileb://payload.json response.json
Get-Content response.json
```

Console: **Test** tab → new event → body `{ "force": false }` → **Test**.

**Expected:** `"statusCode": 200`. With `force: false`, datasets that are not due yet are
skipped. That is still a 200. Use `{ "force": true }` once to prove that a real backup lands in
S3 (`resilience-backups-gcet-2026/backups/...`) and in the `resilience_backups` table.

**If it fails**, read the newest log stream:

```powershell
aws logs tail /aws/lambda/resilience-backup --region ap-south-1 --since 10m
```

| Error | Fix |
|---|---|
| `No module named 'pydantic_core._pydantic_core'` | The layer was built for the wrong platform. Rebuild `deps_layer.zip` for `manylinux2014_x86_64` / cp313 and publish a new layer version. |
| `No module named 'bson'` / `pymongo` | The old zip is still deployed. Re-upload it. |
| `AccessDenied ... s3:PutObject` | Check that `ResilienceLambdaBackupPolicy` allows `arn:aws:s3:::resilience-backups-gcet-2026/backups/*`. |
| `Task timed out after 3.00 seconds` | Run the configuration command above (timeout 60). |
| `ResourceNotFoundException` (DynamoDB) | Table name mismatch. Prefix must be `resilience_`. |

---

## Step 2: Daily schedule with EventBridge (`rate(1 day)`)

The project already has a script that creates the rule, grants invoke permission and wires the
target with retries (2 attempts, 1 h max age):

```powershell
$env:APP_MODE="AWS"; $env:AWS_REGION="ap-south-1"
python aws/infrastructure/setup_eventbridge.py --lambda-arn arn:aws:lambda:ap-south-1:192274357274:function:resilience-backup --schedule "rate(1 day)"
```

Console alternative: **EventBridge → Rules → Create rule** → name `resilience-scheduled-backups`
→ *Schedule* → `rate(1 day)` → target **Lambda function** `resilience-backup` → *Configure
target input → Constant (JSON)* `{"force": false}` → Create. (The console adds the invoke
permission for you.)

Verify:

```powershell
aws events describe-rule --name resilience-scheduled-backups --region ap-south-1
aws events list-targets-by-rule --rule resilience-scheduled-backups --region ap-south-1
```

Cost: 30 invocations a month. That is far below the Lambda free allowance of 1M requests.
To remove the rule later:
`python aws/infrastructure/setup_eventbridge.py --lambda-arn <arn> --delete`.

---

## Step 3: One Free-Tier EC2 instance running the API and dashboard

### 3a. Launch

Console: **EC2 → Launch instance**

| Setting | Value |
|---|---|
| Name | `resilience-api` |
| AMI | Ubuntu Server 24.04 LTS (x86_64), marked *Free tier eligible* |
| Instance type | The type marked *Free tier eligible* (`t3.micro` or `t2.micro` in ap-south-1) |
| Key pair | Create `resilience-key` (.pem) and save it somewhere safe |
| Network | Default VPC, auto-assign public IP **enabled** |
| Security group | Inbound **SSH 22 from My IP** and **HTTP 80 from My IP** (or Anywhere, only if you set `API_AUTH_TOKEN`) |
| Storage | 8–20 GiB gp3 (free tier covers 30 GiB) |
| Advanced → IAM instance profile | **`ResilienceEC2Role`** |

> If `ResilienceEC2Role` is missing from the dropdown, the role has no instance profile. Fix:
> **IAM → Roles → ResilienceEC2Role**, check that the trust policy is `iam_trust_ec2.json`, or
> run `aws iam create-instance-profile --instance-profile-name ResilienceEC2Role` and then
> `aws iam add-role-to-instance-profile --instance-profile-name ResilienceEC2Role --role-name ResilienceEC2Role`.

### 3b. Copy the project to the instance

From Windows (built-in `tar` and `scp`), in the project root:

```powershell
tar --exclude=frontend/node_modules --exclude=.git --exclude=.venv --exclude=local_data --exclude=backups --exclude=logs --exclude=.env -czf ..\resilience.tgz .
```

```powershell
scp -i C:\path\to\resilience-key.pem ..\resilience.tgz ubuntu@<EC2_PUBLIC_IP>:/tmp/
```

```powershell
ssh -i C:\path\to\resilience-key.pem ubuntu@<EC2_PUBLIC_IP>
```

On the instance:

```bash
sudo mkdir -p /opt/data-resilience && sudo chown ubuntu:ubuntu /opt/data-resilience
tar -xzf /tmp/resilience.tgz -C /opt/data-resilience

# 1 GB RAM instances can run out of memory during `npm run build`. Add 2 GB swap first:
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile

# Prove the instance role works (needs no keys):
sudo snap install aws-cli --classic
aws sts get-caller-identity          # should show assumed-role/ResilienceEC2Role/...
```

### 3c. Production `.env` (no AWS keys, ever)

```bash
cat > /opt/data-resilience/.env <<EOF
APP_MODE=AWS
AWS_REGION=ap-south-1
AWS_PROFILE=
S3_BACKUP_BUCKET=resilience-backups-gcet-2026
S3_KEY_PREFIX=backups
DYNAMODB_TABLE_PREFIX=resilience_
CLOUDWATCH_LOG_GROUP=/aws/data-resilience/app
API_AUTH_TOKEN=$(openssl rand -hex 24)
EOF
chmod 600 /opt/data-resilience/.env
grep API_AUTH_TOKEN /opt/data-resilience/.env   # keep this: the dashboard asks for it
```

### 3d. Deploy

```bash
cd /opt/data-resilience
bash aws/deployment/deploy_ec2.sh
```

This installs Python, Node and Nginx, creates the venv, builds the React app, installs the
`resilience-api` systemd service on `127.0.0.1:8000`, and puts Nginx in front on port 80. The
last line should print the `/api/health` JSON with `"app_mode": "AWS"`.

Useful commands:

```bash
sudo systemctl status resilience-api
sudo journalctl -u resilience-api -n 100 --no-pager
sudo nginx -t && sudo systemctl reload nginx
```

### 3e. End-to-end Live Demo Lab test

Open `http://<EC2_PUBLIC_IP>/` and paste the `API_AUTH_TOKEN` when asked. Then:

1. The **Overview** checklist says *Step 1: Load 25 sample customers*. Click it.
2. **Live Demo Lab → Load 25 clean rows**. 25 items appear in DynamoDB table `customers`.
3. **Create backup**. A new object appears in S3 under `backups/customers/` and a row appears in `resilience_backups`.
4. **Delete 5 rows**. The live table shows 5 red *Deleted* rows. The story strip shows *Before 25 / After 20*.
5. **Recover & verify every row**. The result reads *Recovered 25/25*. Table `resilience_restore_test_customers` holds 25 items. `customers` stays at 20, so production was not touched.
6. **Tamper with backup**, then **Recover** again. Recovery must be **blocked** with a broken seal and nothing restored.
7. **Recovery Reports → Download CSV** works with the token.

> The **Orders** sample needs DynamoDB tables `orders` and `resilience_restore_test_orders`
> (partition key `_id`, String, on-demand). Create them before you demo Orders on AWS. The
> Customers demo works with the tables you already have.

### 3f. Keep it free

* **Stop** the instance when you are not demoing. A stopped instance only costs EBS storage, which the free tier covers.
* The public IPv4 address is free for 750 h/month in the free tier. An *Elastic IP* is only free while attached to a running instance.
* DynamoDB tables are on-demand. The S3 lifecycle rule already expires noncurrent versions after 30 days.
* Set a **Billing → Budgets** zero-spend budget so AWS emails you before any charge.
