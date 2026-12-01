"""CloudPulse AWS CloudWatch & Target Health Endpoint (Section 5 & 9)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Response

from backend.app.core.config import settings
from backend.app.core.security import verify_token
from backend.app.schemas.cloudwatch import CloudWatchResponse
from backend.app.services.cloudwatch import get_cloudwatch_summary

router = APIRouter(
    prefix="/cloudwatch",
    tags=["AWS CloudWatch"],
    dependencies=[Depends(verify_token)],
)


@router.get("/summary", response_model=CloudWatchResponse, summary="AWS CloudWatch & ALB Target Health summary")
async def cloudwatch_summary(response: Response):
    response.headers["X-Instance-ID"] = settings.INSTANCE_ID
    return await get_cloudwatch_summary()
