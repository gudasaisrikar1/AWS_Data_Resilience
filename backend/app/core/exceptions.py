"""Domain-specific exceptions shared across adapters and services."""


class ResilienceError(Exception):
    """Base exception for the Data Resilience platform."""


class ConfigurationError(ResilienceError):
    """Raised when environment configuration is invalid or incomplete."""


class DatabaseConnectionError(ResilienceError):
    """Raised when the database adapter cannot reach the backing store."""


class DuplicateRecordError(ResilienceError):
    """Raised when inserting records violates uniqueness constraints."""


class StorageError(ResilienceError):
    """Raised when a storage operation fails or an invalid path is given."""


class DatasetNotFoundError(ResilienceError):
    """Raised when a requested dataset does not exist."""


class BackupNotFoundError(ResilienceError):
    """Raised when a requested backup version does not exist."""


class IntegrityError(ResilienceError):
    """Raised when checksum verification fails or a backup file is corrupted."""


class RestoreSafetyError(ResilienceError):
    """Raised when an operation attempts an unsafe write or drop on production data."""
