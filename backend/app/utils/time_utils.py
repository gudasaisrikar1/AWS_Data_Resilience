"""UTC timestamp and duration helpers."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone


def utc_now() -> datetime:
    """Return timezone-aware current UTC datetime."""
    return datetime.now(timezone.utc)


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return utc_now().isoformat()


def parse_iso(timestamp: str) -> datetime:
    """Parse an ISO-8601 timestamp, assuming UTC if naive."""
    dt = datetime.fromisoformat(timestamp)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def add_days_iso(timestamp: str, days: int) -> str:
    """Add days to an ISO-8601 timestamp and return ISO-8601 string."""
    return (parse_iso(timestamp) + timedelta(days=days)).isoformat()


def format_duration_human(seconds: float) -> str:
    """Format elapsed seconds into a concise human-readable duration."""
    if seconds < 60:
        return f"{seconds:.2f} seconds"
    minutes = seconds / 60.0
    if minutes < 60:
        return f"{minutes:.1f} minutes"
    hours = minutes / 60.0
    return f"{hours:.1f} hours"
