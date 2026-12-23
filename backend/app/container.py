"""Application dependency container wiring adapters and domain services."""

from __future__ import annotations

from functools import lru_cache

from app.adapters.database.base import DatabaseAdapter
from app.adapters.storage.base import StorageAdapter
from app.core.aws_clients import create_boto3_session, get_logs_client
from app.core.config import Settings, get_settings
from app.factory import create_database_adapter, create_storage_adapter
from app.services.audit_service import AuditService, CloudWatchLogShipper
from app.services.backup_service import BackupService
from app.services.checksum_service import ChecksumService
from app.services.dataset_service import DatasetService
from app.services.demo_service import DemoService
from app.services.reporting_service import ReportingService
from app.services.restore_service import RestoreAttemptResult, RestoreService
from app.services.retention_service import RetentionService
from app.services.scheduler_service import SchedulerService
from app.services.validation_service import ValidationService


class AppContainer:
    """Holds initialized adapters and services for a given configuration."""

    def __init__(
        self,
        settings: Settings | None = None,
        db: DatabaseAdapter | None = None,
        storage: StorageAdapter | None = None,
        enable_cloudwatch: bool | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self.db = db or create_database_adapter(self.settings)
        self.storage = storage or create_storage_adapter(self.settings)

        is_local = self.settings.app_mode == "LOCAL"
        cw_shipper = None
        should_enable_cw = (
            enable_cloudwatch if enable_cloudwatch is not None else (not is_local)
        )
        if should_enable_cw:
            try:
                session = create_boto3_session(self.settings)
                cw_shipper = CloudWatchLogShipper(
                    logs_client=get_logs_client(session),
                    log_group=self.settings.cloudwatch_log_group,
                )
            except Exception:
                cw_shipper = None

        self.audit = AuditService(
            db=self.db,
            log_dir=self.settings.log_dir if is_local else None,
            cloudwatch_shipper=cw_shipper,
        )
        self.datasets = DatasetService(db=self.db, audit=self.audit)
        self.checksums = ChecksumService(
            db=self.db,
            storage=self.storage,
            audit=self.audit,
            chunk_size=self.settings.chunk_size_bytes,
        )
        self.backups = BackupService(
            db=self.db,
            storage=self.storage,
            dataset_service=self.datasets,
            checksum_service=self.checksums,
            audit=self.audit,
        )
        self.restore = RestoreService(
            db=self.db,
            storage=self.storage,
            backup_service=self.backups,
            checksum_service=self.checksums,
            audit=self.audit,
        )
        self.validation = ValidationService(
            db=self.db,
            backup_service=self.backups,
            audit=self.audit,
        )
        self.reporting = ReportingService(
            db=self.db,
            reports_dir=self.settings.reports_dir if is_local else None,
            dataset_service=self.datasets,
            backup_service=self.backups,
            restore_service=self.restore,
            validation_service=self.validation,
        )
        self.scheduler = SchedulerService(
            db=self.db,
            dataset_service=self.datasets,
            backup_service=self.backups,
            audit=self.audit,
        )
        self.retention = RetentionService(
            db=self.db,
            storage=self.storage,
            backup_service=self.backups,
            audit=self.audit,
        )
        self.demo = DemoService(
            db=self.db,
            storage=self.storage,
            dataset_service=self.datasets,
            backup_service=self.backups,
            audit=self.audit,
        )
        self.pending_restores: dict[str, RestoreAttemptResult] = {}


@lru_cache(maxsize=1)
def get_container() -> AppContainer:
    """Return the singleton AppContainer for the FastAPI runtime."""
    return AppContainer()
