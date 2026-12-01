"""Tests for Phase 3F CloudWatch integration (off-AWS and botocore.stub.Stubber)."""

from __future__ import annotations

from datetime import datetime, timezone

import boto3
import pytest
from botocore.stub import ANY, Stubber

from backend.app.core.config import settings
from backend.app.services.cloudwatch import CLOUDWATCH_CACHE_KEY, get_cloudwatch_summary
from backend.tests.conftest import auth_headers


@pytest.mark.asyncio
async def test_cloudwatch_off_aws_returns_empty_state(client, fake_redis):
    resp = await client.get("/api/cloudwatch/summary", headers=auth_headers())
    assert resp.status_code == 200
    body = resp.json()
    assert body["is_aws"] is False
    assert body["summary"] is None
    assert body["targets"]["items"] == []


@pytest.mark.asyncio
async def test_cloudwatch_on_aws_with_botocore_stubber_and_60s_cache(fake_redis, monkeypatch):
    monkeypatch.setattr(settings, "AWS_REGION", "us-east-1")
    monkeypatch.setattr(settings, "EC2_INSTANCE_IDS", ["i-0123456789abcdef0"])
    monkeypatch.setattr(
        settings,
        "ALB_ARN",
        "arn:aws:elasticloadbalancing:us-east-1:123456789012:loadbalancer/app/cloudpulse-alb/1234567890abcdef",
    )
    monkeypatch.setattr(
        settings,
        "ALB_TARGET_GROUP_BACKEND_ARN",
        "arn:aws:elasticloadbalancing:us-east-1:123456789012:targetgroup/tg-backend/abcdef1234567890",
    )

    cw_client = boto3.client("cloudwatch", region_name="us-east-1")
    elbv2_client = boto3.client("elbv2", region_name="us-east-1")

    cw_stub = Stubber(cw_client)
    elbv2_stub = Stubber(elbv2_client)

    now = datetime.now(timezone.utc)
    cw_stub.add_response(
        "get_metric_data",
        {
            "MetricDataResults": [
                {"Id": "cpu_0", "Label": "CPUUtilization", "Timestamps": [now], "Values": [23.5], "StatusCode": "Complete"},
                {"Id": "netout_0", "Label": "NetworkOut", "Timestamps": [now], "Values": [4096.0], "StatusCode": "Complete"},
                {"Id": "alb_req", "Label": "RequestCount", "Timestamps": [now], "Values": [1200.0], "StatusCode": "Complete"},
                {"Id": "alb_rt", "Label": "TargetResponseTime", "Timestamps": [now], "Values": [0.018], "StatusCode": "Complete"},
            ]
        },
        {"MetricDataQueries": ANY, "StartTime": ANY, "EndTime": ANY},
    )

    elbv2_stub.add_response(
        "describe_target_health",
        {
            "TargetHealthDescriptions": [
                {
                    "Target": {"Id": "i-0123456789abcdef0", "Port": 8001},
                    "HealthCheckPort": "8001",
                    "TargetHealth": {"State": "healthy", "Reason": "Target.ResponseCodeMismatch", "Description": "Healthy"},
                },
                {
                    "Target": {"Id": "i-0123456789abcdef0", "Port": 8002},
                    "HealthCheckPort": "8002",
                    "TargetHealth": {"State": "unhealthy", "Reason": "Target.FailedHealthChecks", "Description": "Health checks failed"},
                },
            ]
        },
        {"TargetGroupArn": settings.ALB_TARGET_GROUP_BACKEND_ARN},
    )

    with cw_stub, elbv2_stub:
        res = await get_cloudwatch_summary(
            cw_client=cw_client,
            elbv2_client=elbv2_client,
            ec2_id_override="i-0123456789abcdef0",
        )

    assert res.is_aws is True
    assert res.summary is not None
    assert res.summary.cpu_utilization == 23.5
    assert res.summary.request_count == 1200
    assert res.summary.target_response_time_s == 0.018
    assert res.summary.network_out_bytes == 4096.0
    assert len(res.targets.items) == 2
    assert res.targets.items[0].state == "healthy"
    assert res.targets.items[1].state == "unhealthy"

    # Cached in Redis for 60s
    assert CLOUDWATCH_CACHE_KEY in fake_redis.store
    assert fake_redis.ttls[CLOUDWATCH_CACHE_KEY] == 60

    # Second call hits Redis cache without invoking boto3
    res_cached = await get_cloudwatch_summary(ec2_id_override="i-0123456789abcdef0")
    assert res_cached.summary is not None
    assert res_cached.summary.request_count == 1200
