"""Pydantic schemas for cluster and instance metrics."""

from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel


class ClusterMetrics(BaseModel):
    totalRequests: int = 0
    successRequests: int = 0
    failedRequests: int = 0
    rps: float = 0.0
    avgLatencyMs: float = 0.0
    minLatencyMs: float = 0.0
    maxLatencyMs: float = 0.0
    p95LatencyMs: float = 0.0
    dbStatus: str = "unknown"
    dbLatencyMs: float = 0.0
    redisStatus: str = "unknown"
    redisLatencyMs: float = 0.0


class InstanceMetrics(BaseModel):
    id: str
    hostname: str
    port: int
    status: str = "unknown"
    uptime_s: float = 0.0
    requests_count: int = 0
    avg_latency_ms: float = 0.0
    rps: float = 0.0
    cpu_percent: float = 0.0
    last_heartbeat: Optional[datetime] = None
