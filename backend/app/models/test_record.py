"""TestRecord ORM model — stores test/seed data records."""

from __future__ import annotations

from sqlalchemy import (
    Column, Integer, String, Text, Float, DateTime, Index,
    func,
)

from backend.app.models.base import Base


class TestRecord(Base):
    __tablename__ = "test_records"

    id = Column(Integer, primary_key=True, autoincrement=True)
    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)
    value = Column(Float, nullable=False)
    category = Column(String(100), nullable=False, index=True)
    source = Column(String(50), nullable=False)  # seed | manual | load_test
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=True,
    )

    __table_args__ = (
        Index("ix_test_records_category", "category"),
    )
