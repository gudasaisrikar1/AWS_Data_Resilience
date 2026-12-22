"""Adapter factory that wires LOCAL or AWS implementations from Settings."""

from __future__ import annotations

from app.adapters.database.base import DatabaseAdapter
from app.adapters.database.dynamodb_adapter import DynamoDBAdapter
from app.adapters.database.mongo_adapter import MongoDatabaseAdapter
from app.adapters.storage.base import StorageAdapter
from app.adapters.storage.local_adapter import LocalStorageAdapter
from app.adapters.storage.s3_adapter import S3StorageAdapter
from app.core.aws_clients import (
    create_boto3_session,
    get_dynamodb_client,
    get_dynamodb_resource,
    get_s3_client,
)
from app.core.config import Settings, get_settings


def create_database_adapter(settings: Settings | None = None) -> DatabaseAdapter:
    """Return the configured DatabaseAdapter (MongoDB for LOCAL, DynamoDB for AWS)."""
    cfg = settings or get_settings()
    if cfg.app_mode == "LOCAL":
        return MongoDatabaseAdapter(
            mongo_uri=cfg.mongo_uri,
            db_name=cfg.mongo_db_name,
        )

    cfg.validate_aws_settings(require_s3_bucket=False)
    session = create_boto3_session(cfg)
    return DynamoDBAdapter(
        ddb_resource=get_dynamodb_resource(session),
        ddb_client=get_dynamodb_client(session),
        table_prefix=cfg.dynamodb_table_prefix,
    )


def create_storage_adapter(settings: Settings | None = None) -> StorageAdapter:
    """Return the configured StorageAdapter (Local FS for LOCAL, S3 for AWS)."""
    cfg = settings or get_settings()
    if cfg.app_mode == "LOCAL":
        return LocalStorageAdapter(base_dir=cfg.backup_dir)

    cfg.validate_aws_settings(require_s3_bucket=True)
    session = create_boto3_session(cfg)
    return S3StorageAdapter(
        s3_client=get_s3_client(session),
        bucket_name=cfg.s3_backup_bucket,
        key_prefix=cfg.s3_key_prefix,
    )
