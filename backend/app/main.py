"""CloudPulse FastAPI Application Entry Point.

Educational Final-Year Project: Cloud Infrastructure Monitoring & Load Testing Dashboard.
Implements instance identity header propagation, clean error models, and lifecycle management.
"""

from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backend.app.core.config import settings
from backend.app.api.router import api_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application Lifespan Context Manager.

    Handles startup tasks (DB pool, Redis pool, heartbeat worker)
    and graceful shutdown.
    """
    # Startup
    yield
    # Shutdown


app = FastAPI(
    title="CloudPulse API",
    description="Educational cloud infrastructure observation and load testing platform backend.",
    version="1.0.0",
    docs_url="/docs" if settings.DEBUG else None,
    redoc_url=None,
    openapi_url="/openapi.json" if settings.DEBUG else None,
    lifespan=lifespan
)

# CORS Middleware (Local dev support; in production Nginx proxies same-origin)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Instance-ID", "X-Cache-Status", "X-CloudPulse-Run-Id"]
)


@app.middleware("http")
async def instance_identity_middleware(request: Request, call_next):
    """Attach X-Instance-ID header to every response (Section 4.1).

    Guarantees client knows which backend process physically handled the request.
    """
    response: Response = await call_next(request)
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    return response


# Mount central API router
app.include_router(api_router)


@app.get("/")
async def root():
    """Root redirect / identity endpoint."""
    return {
        "project": "CloudPulse",
        "instance_id": settings.INSTANCE_ID,
        "status": "online",
        "docs": "/docs" if settings.DEBUG else "protected"
    }
