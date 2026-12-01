"""Pydantic schemas for TestRecord CRUD."""

from __future__ import annotations

from datetime import datetime
from typing import List, Literal, Optional

from pydantic import ConfigDict, Field

from backend.app.schemas.common import ContractModel

RecordSource = Literal["seed", "manual", "load_test"]


class RecordCreate(ContractModel):
    name: str = Field(min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=2000)
    value: float
    category: str = Field(min_length=1, max_length=100)
    source: RecordSource = "manual"


class RecordUpdate(ContractModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=2000)
    value: Optional[float] = None
    category: Optional[str] = Field(default=None, min_length=1, max_length=100)
    source: Optional[RecordSource] = None


class RecordResponse(ContractModel):
    # from_attributes lets the ORM object be returned directly.
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: int
    name: str
    description: Optional[str] = None
    value: float
    category: str
    source: RecordSource
    created_at: datetime
    updated_at: Optional[datetime] = None


class RecordListResponse(ContractModel):
    items: List[RecordResponse]
    total: int
    page: int
    limit: int
