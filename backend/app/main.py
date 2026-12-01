"""CloudPulse FastAPI Application Entry Point.

Educational Final-Year Project: Cloud Infrastructure Monitoring & Load Testing Dashboard.
Implements instance identity header propagation, metrics middleware, and lifecycle management.
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from backend.app.api.router import api_router
from backend.app.api.ws import router as ws_router
from backend.app.cache.redis_client import close_redis_pool, create_redis_pool
from backend.app.core.config import settings
from backend.app.database.listeners import register_listeners
from backend.app.database.session import close_engine_pool, create_engine_pool
from backend.app.monitoring.collector import run_collector_loop
from backend.app.monitoring.heartbeat import run_health_toggle_sync_loop, run_heartbeat_loop
from backend.app.monitoring.middleware import RequestMetricsMiddleware
from backend.app.monitoring.retention import run_retention_loop
from backend.app.monitoring.ws_hub import ws_hub
from backend.app.services.loadtest import loadtest_service


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application Lifespan Context Manager.

    Opens DB + Redis pools, attaches SQLAlchemy listeners, and runs background
    monitoring tasks (collector, heartbeat, retention).
    """
    engine = create_engine_pool()
    register_listeners(engine)
    create_redis_pool()

    tasks = [
        asyncio.create_task(run_collector_loop(), name="cp-collector"),
        asyncio.create_task(run_heartbeat_loop(), name="cp-heartbeat"),
        asyncio.create_task(run_health_toggle_sync_loop(), name="cp-health-sync"),
        asyncio.create_task(run_retention_loop(), name="cp-retention"),
        asyncio.create_task(ws_hub.run_pubsub_loop(), name="cp-ws-pubsub"),
        asyncio.create_task(ws_hub.run_broadcaster_loop(), name="cp-ws-broadcaster"),
    ]
    try:
        yield
    finally:
        await loadtest_service.shutdown()
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        await close_redis_pool()
        await close_engine_pool()


app = FastAPI(
    title="CloudPulse API",
    description="Educational cloud infrastructure observation and load testing platform backend.",
    version="1.0.0",
    docs_url="/docs" if settings.DEBUG else None,
    redoc_url=None,
    openapi_url="/openapi.json" if settings.DEBUG else None,
    lifespan=lifespan,
)

# Restrict CORS to explicitly configured origins (empty by default behind Nginx gateway)
if settings.CORS_ORIGINS:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.CORS_ORIGINS,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Instance-ID", "X-Cache-Status", "X-CloudPulse-Run-Id"],
    )

# Request metrics middleware (bounded queue -> Redis pipeline)
app.add_middleware(RequestMetricsMiddleware)


@app.middleware("http")
async def instance_identity_middleware(request: Request, call_next):
    """Attach X-Instance-ID header to every response (Section 4.1)."""
    response: Response = await call_next(request)
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    return response


# Mount central API router & WebSocket router
app.include_router(api_router)
app.include_router(ws_router)


@app.get("/")
async def root():
    """Root redirect / identity endpoint."""
    return {
        "project": "CloudPulse",
        "instance_id": settings.INSTANCE_ID,
        "status": "online",
        "docs": "/docs" if settings.DEBUG else "protected",
    }
