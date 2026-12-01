"""AWS CloudWatch & ALB Target Health integration (Section 9).

Uses boto3 with the EC2 instance IAM role (never access keys), runs blocking
SDK calls in `asyncio.to_thread`, and caches results in Redis for 60 seconds.
Off-AWS, returns `{is_aws: false, ...}` immediately.
"""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import boto3
from botocore.exceptions import BotoCoreError, ClientError
from redis.exceptions import RedisError

from backend.app.api.health import CACHED_EC2_ID
from backend.app.cache.redis_client import get_redis
from backend.app.core.config import settings
from backend.app.monitoring.reader import iso_now
from backend.app.schemas.cloudwatch import (
    CloudWatchResponse,
    CloudWatchSummary,
    CloudWatchTarget,
    CloudWatchTargetList,
)

logger = logging.getLogger(__name__)

CLOUDWATCH_CACHE_KEY = "cp:cloudwatch:summary"
CLOUDWATCH_CACHE_TTL_S = 60
CLOUDWATCH_PERIOD_S = 300  # 5-minute default EC2/ALB granularity


def _extract_alb_dimension(alb_arn: Optional[str]) -> Optional[str]:
    """Extract LoadBalancer dimension from ARN (the part after 'loadbalancer/')."""
    if not alb_arn or "loadbalancer/" not in alb_arn:
        return None
    return alb_arn.split("loadbalancer/", 1)[1]


def _extract_tg_dimension(tg_arn: Optional[str]) -> Optional[str]:
    """Extract TargetGroup dimension from ARN (targetgroup/<name>/<id> after last ':')."""
    if not tg_arn or ":" not in tg_arn:
        return None
    return tg_arn.rsplit(":", 1)[-1]


def _fetch_aws_sync(
    cw_client: Any,
    elbv2_client: Any,
    ec2_id: str,
) -> CloudWatchResponse:
    """Synchronous boto3 fetch executed inside asyncio.to_thread."""
    now = datetime.now(timezone.utc)
    start_time = now - timedelta(minutes=15)

    instance_ids = settings.EC2_INSTANCE_IDS or [ec2_id]
    queries: List[Dict[str, Any]] = []

    for idx, iid in enumerate(instance_ids):
        queries.append(
            {
                "Id": f"cpu_{idx}",
                "MetricStat": {
                    "Metric": {
                        "Namespace": "AWS/EC2",
                        "MetricName": "CPUUtilization",
                        "Dimensions": [{"Name": "InstanceId", "Value": iid}],
                    },
                    "Period": CLOUDWATCH_PERIOD_S,
                    "Stat": "Average",
                },
                "ReturnData": True,
            }
        )
        queries.append(
            {
                "Id": f"netout_{idx}",
                "MetricStat": {
                    "Metric": {
                        "Namespace": "AWS/EC2",
                        "MetricName": "NetworkOut",
                        "Dimensions": [{"Name": "InstanceId", "Value": iid}],
                    },
                    "Period": CLOUDWATCH_PERIOD_S,
                    "Stat": "Sum",
                },
                "ReturnData": True,
            }
        )

    alb_dim = _extract_alb_dimension(settings.ALB_ARN)
    tg_dim = _extract_tg_dimension(settings.ALB_TARGET_GROUP_BACKEND_ARN)
    if alb_dim and tg_dim:
        alb_dims = [
            {"Name": "LoadBalancer", "Value": alb_dim},
            {"Name": "TargetGroup", "Value": tg_dim},
        ]
        for qid, mname, stat in (
            ("alb_req", "RequestCount", "Sum"),
            ("alb_rt", "TargetResponseTime", "Average"),
            ("alb_healthy", "HealthyHostCount", "Average"),
            ("alb_unhealthy", "UnHealthyHostCount", "Average"),
        ):
            queries.append(
                {
                    "Id": qid,
                    "MetricStat": {
                        "Metric": {
                            "Namespace": "AWS/ApplicationELB",
                            "MetricName": mname,
                            "Dimensions": alb_dims,
                        },
                        "Period": CLOUDWATCH_PERIOD_S,
                        "Stat": stat,
                    },
                    "ReturnData": True,
                }
            )

    cpu_vals: List[float] = []
    net_vals: List[float] = []
    req_count: Optional[int] = None
    target_rt: Optional[float] = None

    if queries:
        metric_resp = cw_client.get_metric_data(
            MetricDataQueries=queries,
            StartTime=start_time,
            EndTime=now,
        )
        for res in metric_resp.get("MetricDataResults", []):
            vals = res.get("Values") or []
            if not vals:
                continue
            latest = float(vals[0])
            rid = res.get("Id", "")
            if rid.startswith("cpu_"):
                cpu_vals.append(latest)
            elif rid.startswith("netout_"):
                net_vals.append(latest)
            elif rid == "alb_req":
                req_count = int(latest)
            elif rid == "alb_rt":
                target_rt = round(latest, 4)

    targets: List[CloudWatchTarget] = []
    if settings.ALB_TARGET_GROUP_BACKEND_ARN:
        th_resp = elbv2_client.describe_target_health(
            TargetGroupArn=settings.ALB_TARGET_GROUP_BACKEND_ARN
        )
        for desc in th_resp.get("TargetHealthDescriptions", []):
            tgt = desc.get("Target", {})
            health = desc.get("TargetHealth", {})
            targets.append(
                CloudWatchTarget(
                    instance_id=tgt.get("Id"),
                    port=tgt.get("Port"),
                    state=health.get("State"),
                    reason=health.get("Description") or health.get("Reason"),
                    health_check_path="/api/health",
                )
            )

    summary = CloudWatchSummary(
        cpu_utilization=round(sum(cpu_vals) / len(cpu_vals), 2) if cpu_vals else None,
        request_count=req_count,
        target_response_time_s=target_rt,
        network_out_bytes=round(sum(net_vals), 2) if net_vals else None,
    )

    return CloudWatchResponse(
        is_aws=True,
        region=settings.AWS_REGION,
        generated_at=now,
        period_s=CLOUDWATCH_PERIOD_S,
        summary=summary,
        targets=CloudWatchTargetList(items=targets),
    )


async def get_cloudwatch_summary(
    cw_client: Any = None,
    elbv2_client: Any = None,
    ec2_id_override: Optional[str] = None,
) -> CloudWatchResponse:
    """Return CloudWatch & ALB target health summary (cached 60s in Redis)."""
    ec2_id = ec2_id_override if ec2_id_override is not None else CACHED_EC2_ID
    if not ec2_id:
        return CloudWatchResponse(
            is_aws=False,
            region=None,
            generated_at=iso_now(),
            period_s=None,
            summary=None,
            targets=CloudWatchTargetList(items=[]),
        )

    redis_client = get_redis()
    if redis_client is not None:
        try:
            cached = await redis_client.get(CLOUDWATCH_CACHE_KEY)
            if cached is not None:
                return CloudWatchResponse.model_validate_json(cached)
        except (RedisError, OSError, ValueError):
            pass

    cw = cw_client or boto3.client("cloudwatch", region_name=settings.AWS_REGION)
    elbv2 = elbv2_client or boto3.client("elbv2", region_name=settings.AWS_REGION)

    try:
        result = await asyncio.to_thread(_fetch_aws_sync, cw, elbv2, ec2_id)
    except (BotoCoreError, ClientError, Exception) as exc:
        logger.warning("AWS CloudWatch query failed: %s", exc)
        return CloudWatchResponse(
            is_aws=True,
            region=settings.AWS_REGION,
            generated_at=iso_now(),
            period_s=CLOUDWATCH_PERIOD_S,
            summary=None,
            targets=CloudWatchTargetList(items=[]),
        )

    if redis_client is not None:
        try:
            await redis_client.set(
                CLOUDWATCH_CACHE_KEY,
                result.model_dump_json(),
                ex=CLOUDWATCH_CACHE_TTL_S,
            )
        except (RedisError, OSError):
            pass

    return result
