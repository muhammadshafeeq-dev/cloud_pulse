"""RequestLog ORM model — stores per-request telemetry."""

from __future__ import annotations

import uuid

from sqlalchemy import (
    Column, BigInteger, String, Integer, Float, DateTime, Index,
)
from sqlalchemy.dialects.postgresql import UUID

from backend.app.models.base import Base


class RequestLog(Base):
    __tablename__ = "request_logs"

    id = Column(BigInteger, primary_key=True, autoincrement=True)
    request_id = Column(UUID(as_uuid=True), default=uuid.uuid4, nullable=False)
    ts = Column(DateTime(timezone=True), nullable=False, index=True)
    method = Column(String(10), nullable=False)
    path = Column(String(500), nullable=False)
    status = Column(Integer, nullable=False)
    duration_ms = Column(Float, nullable=False)
    instance_id = Column(String(50), nullable=False, index=True)
    cache_status = Column(String(20), nullable=True)
    db_status = Column(String(20), nullable=True)
    run_id = Column(UUID(as_uuid=True), nullable=True)

    __table_args__ = (
        Index("ix_request_logs_ts", "ts"),
        Index("ix_request_logs_instance_id", "instance_id"),
    )
