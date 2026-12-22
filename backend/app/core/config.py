"""Environment-driven application configuration for LOCAL and AWS modes."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from pydantic import BaseModel, Field

from app.core.exceptions import ConfigurationError

# Resolve project root: <root>/backend/app/core/config.py -> parents[3]
PROJECT_ROOT = Path(__file__).resolve().parents[3]


def _resolve_path(raw_path: str) -> Path:
    """Resolve relative paths against the project root."""
    candidate = Path(raw_path)
    if candidate.is_absolute():
        return candidate
    return (PROJECT_ROOT / candidate).resolve()


class Settings(BaseModel):
    """Typed configuration loaded from environment variables and .env."""

    app_mode: Literal["LOCAL", "AWS"] = "LOCAL"
    mongo_uri: str = "mongodb://localhost:27017"
    mongo_db_name: str = "data_resilience"

    backup_dir: Path = Field(default_factory=lambda: PROJECT_ROOT / "backups")
    reports_dir: Path = Field(default_factory=lambda: PROJECT_ROOT / "reports")
    local_data_dir: Path = Field(default_factory=lambda: PROJECT_ROOT / "local_data")
    log_dir: Path = Field(default_factory=lambda: PROJECT_ROOT / "logs")

    default_retention_days: int = 30
    chunk_size_bytes: int = 65536

    aws_region: str = "us-east-1"
    aws_profile: str = ""
    s3_backup_bucket: str = ""
    s3_key_prefix: str = "backups"
    dynamodb_table_prefix: str = "resilience_"
    cloudwatch_log_group: str = "/aws/data-resilience/app"
    api_auth_token: str = ""

    def ensure_local_directories(self) -> None:
        """Create local storage directories if running in LOCAL mode."""
        for directory in (
            self.backup_dir,
            self.reports_dir,
            self.local_data_dir,
            self.log_dir,
        ):
            directory.mkdir(parents=True, exist_ok=True)

    def validate_aws_settings(self, require_s3_bucket: bool = False) -> None:
        """Validate required AWS configuration when operating in AWS mode."""
        if not self.aws_region.strip():
            raise ConfigurationError("AWS_REGION must be set when APP_MODE=AWS.")
        if require_s3_bucket and not self.s3_backup_bucket.strip():
            raise ConfigurationError(
                "S3_BACKUP_BUCKET must be configured when using S3 storage in AWS mode."
            )
        if not self.dynamodb_table_prefix.strip():
            raise ConfigurationError("DYNAMODB_TABLE_PREFIX must not be empty.")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Load settings from .env and process environment (cached)."""
    env_file = PROJECT_ROOT / ".env"
    if env_file.exists():
        load_dotenv(env_file)

    raw_mode = os.getenv("APP_MODE", "LOCAL").strip().upper()
    if raw_mode not in ("LOCAL", "AWS"):
        raise ConfigurationError(
            f"Unsupported APP_MODE '{raw_mode}'. Expected 'LOCAL' or 'AWS'."
        )

    settings = Settings(
        app_mode=raw_mode,  # type: ignore[arg-type]
        mongo_uri=os.getenv("MONGO_URI", "mongodb://localhost:27017"),
        mongo_db_name=os.getenv("MONGO_DB_NAME", "data_resilience"),
        backup_dir=_resolve_path(os.getenv("BACKUP_DIR", "./backups")),
        reports_dir=_resolve_path(os.getenv("REPORTS_DIR", "./reports")),
        local_data_dir=_resolve_path(os.getenv("LOCAL_DATA_DIR", "./local_data")),
        log_dir=_resolve_path(os.getenv("LOG_DIR", "./logs")),
        default_retention_days=int(os.getenv("DEFAULT_RETENTION_DAYS", "30")),
        chunk_size_bytes=int(os.getenv("CHUNK_SIZE_BYTES", "65536")),
        aws_region=os.getenv("AWS_REGION", "us-east-1").strip(),
        aws_profile=os.getenv("AWS_PROFILE", "").strip(),
        s3_backup_bucket=os.getenv("S3_BACKUP_BUCKET", "").strip(),
        s3_key_prefix=os.getenv("S3_KEY_PREFIX", "backups").strip("/") or "backups",
        dynamodb_table_prefix=os.getenv("DYNAMODB_TABLE_PREFIX", "resilience_").strip(),
        cloudwatch_log_group=os.getenv(
            "CLOUDWATCH_LOG_GROUP", "/aws/data-resilience/app"
        ).strip(),
        api_auth_token=os.getenv("API_AUTH_TOKEN", "").strip(),
    )

    if settings.app_mode == "LOCAL":
        settings.ensure_local_directories()

    return settings
