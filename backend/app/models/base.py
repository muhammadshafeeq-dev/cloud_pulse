"""SQLAlchemy async declarative base for CloudPulse models."""

from sqlalchemy.orm import DeclarativeBase


class Base(DeclarativeBase):
    """Base class for all CloudPulse ORM models."""
    pass
