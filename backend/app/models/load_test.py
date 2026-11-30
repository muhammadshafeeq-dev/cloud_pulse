"""Load-test ORM models — runs and aggregated results."""

from __future__ import annotations

import uuid

from sqlalchemy import (
    Column, String, Integer, Float, Boolean, DateTime, JSON,
    ForeignKey,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship

from backend.app.models.base import Base


class LoadTestRun(Base):
    __tablename__ = "load_test_runs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    scenario = Column(String, nullable=False)
    endpoint = Column(String, nullable=False)
    method = Column(String, nullable=False)
    users = Column(Integer, nullable=False)
    spawn_rate = Column(Integer, nullable=False)
    duration_s = Column(Integer, nullable=False)
    cache_enabled = Column(Boolean, nullable=False, default=True)
    comparison_group_id = Column(UUID(as_uuid=True), nullable=True)
    status = Column(String, nullable=False, default="pending")
    stop_reason = Column(String, nullable=True)
    started_at = Column(DateTime(timezone=True), nullable=False)
    ended_at = Column(DateTime(timezone=True), nullable=True)
    config = Column(JSON, nullable=True)

    results = relationship("LoadTestResult", back_populates="run", lazy="selectin")


class LoadTestResult(Base):
    __tablename__ = "load_test_results"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    run_id = Column(
        UUID(as_uuid=True),
        ForeignKey("load_test_runs.id", ondelete="CASCADE"),
        nullable=False,
    )

    totals = Column(Integer, nullable=False)
    avg_ms = Column(Float, nullable=False)
    min_ms = Column(Float, nullable=False)
    max_ms = Column(Float, nullable=False)
    p50_ms = Column(Float, nullable=False)
    p95_ms = Column(Float, nullable=False)
    p99_ms = Column(Float, nullable=False)
    rps_avg = Column(Float, nullable=False)
    rps_peak = Column(Float, nullable=False)
    per_instance = Column(JSON, nullable=True)
    cache_hits = Column(Integer, nullable=False, default=0)
    cache_misses = Column(Integer, nullable=False, default=0)
    db_queries = Column(Integer, nullable=False, default=0)
    db_avg_ms = Column(Float, nullable=False, default=0.0)
    timeseries = Column(JSON, nullable=True)

    run = relationship("LoadTestRun", back_populates="results")
