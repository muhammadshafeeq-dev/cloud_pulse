"""Shared base model and error shape (docs/api-contract.md, section 1)."""

from __future__ import annotations

from typing import List, Union

from pydantic import BaseModel, ConfigDict


class ContractModel(BaseModel):
    """Base for every wire schema.

    extra="forbid": an example or response with an unknown key fails loudly,
    so the contract and the code cannot drift apart silently.
    """

    model_config = ConfigDict(extra="forbid")


class ErrorItem(BaseModel):
    """One validation problem. FastAPI adds `input`/`ctx`, so extras are allowed here."""

    model_config = ConfigDict(extra="allow")

    loc: List[Union[str, int]]
    msg: str
    type: str


class ErrorResponse(BaseModel):
    """{detail: string | [{loc,msg,type}]}"""

    model_config = ConfigDict(extra="forbid")

    detail: Union[str, List[ErrorItem]]
