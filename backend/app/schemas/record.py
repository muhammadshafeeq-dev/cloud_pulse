"""Pydantic schemas for TestRecord CRUD."""

from __future__ import annotations

from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, Field


class RecordCreate(BaseModel):
    name: str
    description: Optional[str] = None
    value: float
    category: str
    source: str = "manual"


class RecordUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    value: Optional[float] = None
    category: Optional[str] = None
    source: Optional[str] = None


class RecordResponse(BaseModel):
    id: int
    name: str
    description: Optional[str] = None
    value: float
    category: str
    source: str
    created_at: datetime
    updated_at: Optional[datetime] = None

    model_config = {"from_attributes": True}


class RecordListResponse(BaseModel):
    items: List[RecordResponse]
    total: int
    page: int
    limit: int
