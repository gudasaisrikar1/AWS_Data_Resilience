#!/usr/bin/env bash
set -euo pipefail

# Stage 13: Ubuntu EC2 setup script for FastAPI + React + Nginx (AWS Mode)
# Prerequisites: EC2 instance with attached IAM Instance Profile (no hardcoded AWS keys).

APP_DIR="/opt/data-resilience"

echo "[1/6] Installing OS packages (Python, Nginx)..."
sudo apt-get update -y
sudo apt-get install -y python3-venv python3-pip nginx curl

echo "[2/6] Setting up Python virtual environment..."
cd "${APP_DIR}"
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r backend/requirements.txt

echo "[3/6] Preparing React frontend..."
if [ -f "${APP_DIR}/frontend/dist/index.html" ]; then
  echo "Pre-built frontend/dist found; skipping Node.js build on EC2."
else
  if ! command -v npm >/dev/null 2>&1; then
    curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
    sudo apt-get install -y nodejs
  fi
  cd "${APP_DIR}/frontend"
  npm ci
  npm run build
fi

echo "[4/6] Configuring systemd service for FastAPI..."
sudo cp "${APP_DIR}/aws/deployment/resilience-api.service" /etc/systemd/system/resilience-api.service
sudo systemctl daemon-reload
sudo systemctl enable resilience-api
sudo systemctl restart resilience-api

echo "[5/6] Configuring Nginx reverse proxy..."
sudo cp "${APP_DIR}/aws/deployment/nginx-resilience.conf" /etc/nginx/sites-available/resilience
sudo ln -sf /etc/nginx/sites-available/resilience /etc/nginx/sites-enabled/resilience
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl restart nginx

echo "[6/6] Verifying local API health..."
curl -fsS http://127.0.0.1:8000/api/health
echo ""
echo "Deployment complete. Configure HTTPS with Certbot before exposing publicly."
