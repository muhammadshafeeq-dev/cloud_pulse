"""CloudPulse Central API Router.

Mounts all sub-routers with standard REST conventions and OpenAPI tagging.
"""

from fastapi import APIRouter

from backend.app.api.health import router as health_router
from backend.app.api.admin import router as admin_router

api_router = APIRouter(prefix="/api")

# Phase 1: Mount health and admin failure toggle
api_router.include_router(health_router)
api_router.include_router(admin_router)
