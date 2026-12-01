"""CloudPulse Instances Endpoint (Section 4.2 & 5).

Reads live instance heartbeats (`cp:instance:*`) from Redis.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response

from backend.app.core.config import settings
from backend.app.core.security import verify_token
from backend.app.monitoring.reader import iso_now, read_instances
from backend.app.schemas.metric import InstancesResponse

router = APIRouter(
    tags=["Instances"],
    dependencies=[Depends(verify_token)],
)


@router.get("/instances", response_model=InstancesResponse, summary="List backend instances from heartbeats")
async def get_instances(response: Response):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    items = await read_instances()
    return InstancesResponse(
        generated_at=iso_now(),
        items=items,
    )
