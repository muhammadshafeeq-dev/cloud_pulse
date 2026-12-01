"""CloudPulse Central API Router.

Mounts all sub-routers with standard REST conventions and OpenAPI tagging.
"""

from fastapi import APIRouter

from backend.app.api.admin import router as admin_router
from backend.app.api.cloudwatch import router as cloudwatch_router
from backend.app.api.data import router as data_router
from backend.app.api.health import router as health_router
from backend.app.api.instances import router as instances_router
from backend.app.api.loadtests import router as loadtests_router
from backend.app.api.metrics import router as metrics_router
from backend.app.api.records import router as records_router

api_router = APIRouter(prefix="/api")

# Phase 1 + Phase 3A-3F routers
api_router.include_router(health_router)
api_router.include_router(admin_router)
api_router.include_router(data_router)
api_router.include_router(records_router)
api_router.include_router(instances_router)
api_router.include_router(metrics_router)
api_router.include_router(loadtests_router)
api_router.include_router(cloudwatch_router)
