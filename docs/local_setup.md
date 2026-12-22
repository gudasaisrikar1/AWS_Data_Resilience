# Local Setup & Verification Guide

## Prerequisites

* **Python**: 3.13+
* **MongoDB Community Server**: running locally on `mongodb://localhost:27017`
* **Node.js & npm**: Node 20+ (verified with Node 22 / npm 10)

## 1. Environment Configuration

Inspect `.env` at the repository root (created from `.env.example`):

```env
APP_MODE=LOCAL
MONGO_URI=mongodb://localhost:27017
MONGO_DB_NAME=data_resilience
BACKUP_DIR=./backups
REPORTS_DIR=./reports
LOCAL_DATA_DIR=./local_data
LOG_DIR=./logs
DEFAULT_RETENTION_DAYS=30
CHUNK_SIZE_BYTES=65536
```

## 2. Start the Backend API

```powershell
cd H:\Projects\AWS\AWS_Antigravity\backend
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

On startup, the backend connects to `data_resilience`, registers the `customers` dataset (seeding 5 synthetic records if `customers` is empty), and exposes API docs at `http://127.0.0.1:8000/docs`.

## 3. Start the Frontend Dashboard

In a second terminal:

```powershell
cd H:\Projects\AWS\AWS_Antigravity\frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Vite proxies `/api/*` requests to `http://127.0.0.1:8000`.

## 4. Run Automated Tests (All 12 Scenarios + API Integration)

```powershell
cd H:\Projects\AWS\AWS_Antigravity
pytest backend/tests/test_resilience_suite.py -v
```

Each test runs against a uniquely named temporary MongoDB database and temporary local directories, then cleans up automatically on teardown.
