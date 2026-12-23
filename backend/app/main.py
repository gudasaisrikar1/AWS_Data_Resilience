"""FastAPI application entrypoint with lifespan initialization and local scheduler loop."""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import AsyncIterator

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import router
from app.container import get_container
from app.core.exceptions import (
    BackupNotFoundError,
    DatasetNotFoundError,
    DuplicateRecordError,
    ResilienceError,
)


async def _local_scheduler_loop() -> None:
    """Background loop that checks due backup policies when enabled in LOCAL mode."""
    container = get_container()
    while True:
        interval = 30
        try:
            status = container.scheduler.get_status()
            interval = max(5, status.tick_interval_seconds)
            if status.enabled:
                container.scheduler.run_due_backups(force_all_scheduled=False)
        except Exception as exc:
            try:
                container.audit.record_event(
                    event_type="SYSTEM_ERROR",
                    severity="ERROR",
                    message=f"Scheduler background tick failed: {exc}",
                )
            except Exception:
                pass
        await asyncio.sleep(interval)


@contextlib.asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    """Initialize indexes, baseline dataset registration, and optional local scheduler."""
    container = get_container()
    try:
        container.db.ping()
        container.db.ensure_indexes()
        container.datasets.ensure_default_customers_dataset()
    except Exception as exc:
        container.audit.record_event(
            event_type="SYSTEM_ERROR",
            severity="ERROR",
            message=f"Startup initialization warning: {exc}",
        )

    scheduler_task = None
    if container.settings.app_mode == "LOCAL":
        scheduler_task = asyncio.create_task(_local_scheduler_loop())
    try:
        yield
    finally:
        if scheduler_task is not None:
            scheduler_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await scheduler_task
        container.db.close()


def create_app() -> FastAPI:
    """Construct the FastAPI application."""
    application = FastAPI(
        title="Automated Data Resilience, Snapshot Integrity & Recovery Verification Plane",
        version="1.0.0",
        lifespan=lifespan,
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    application.include_router(router)

    @application.middleware("http")
    async def api_token_auth_middleware(request: Request, call_next):
        """Enforce optional API_AUTH_TOKEN on /api/* (except /api/health) for public EC2."""
        token = get_container().settings.api_auth_token
        path = request.url.path
        if token and path.startswith("/api/") and path != "/api/health":
            header_key = request.headers.get("X-API-Key", "")
            auth_header = request.headers.get("Authorization", "")
            bearer = auth_header[7:].strip() if auth_header.startswith("Bearer ") else ""
            if header_key != token and bearer != token:
                return JSONResponse(
                    status_code=401,
                    content={"error": "Unauthorized", "detail": "Valid API authentication token required."},
                )
        return await call_next(request)

    @application.exception_handler(ResilienceError)
    async def resilience_exception_handler(_request: Request, exc: ResilienceError):
        status_code = 400
        if isinstance(exc, (DatasetNotFoundError, BackupNotFoundError)):
            status_code = 404
        elif isinstance(exc, DuplicateRecordError):
            status_code = 409
        return JSONResponse(
            status_code=status_code,
            content={"error": exc.__class__.__name__, "detail": str(exc)},
        )

    return application


app = create_app()
