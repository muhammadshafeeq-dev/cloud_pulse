"""Tests for /api/test-records CRUD and Pydantic validation."""

from __future__ import annotations

import pytest

from backend.tests.conftest import auth_headers


@pytest.mark.asyncio
async def test_crud_round_trip(client):
    # Create
    create_resp = await client.post(
        "/api/test-records",
        headers=auth_headers(),
        json={
            "name": "node-alpha",
            "description": "Primary test record",
            "value": 42.5,
            "category": "Compute",
            "source": "manual",
        },
    )
    assert create_resp.status_code == 201
    created = create_resp.json()
    record_id = created["id"]
    assert created["name"] == "node-alpha"
    assert created["category"] == "Compute"

    # List
    list_resp = await client.get("/api/test-records?page=1&limit=10", headers=auth_headers())
    assert list_resp.status_code == 200
    body = list_resp.json()
    assert body["total"] == 1
    assert len(body["items"]) == 1
    assert body["items"][0]["id"] == record_id

    # Update
    put_resp = await client.put(
        f"/api/test-records/{record_id}",
        headers=auth_headers(),
        json={"value": 99.9, "category": "Database"},
    )
    assert put_resp.status_code == 200
    updated = put_resp.json()
    assert updated["value"] == 99.9
    assert updated["category"] == "Database"

    # Delete
    del_resp = await client.delete(f"/api/test-records/{record_id}", headers=auth_headers())
    assert del_resp.status_code == 204

    # Verify deleted (404 on second delete)
    del_again = await client.delete(f"/api/test-records/{record_id}", headers=auth_headers())
    assert del_again.status_code == 404


@pytest.mark.asyncio
async def test_crud_validation_returns_422(client):
    # Empty name and invalid source should fail Pydantic validation
    bad_resp = await client.post(
        "/api/test-records",
        headers=auth_headers(),
        json={
            "name": "",
            "value": "not-a-number",
            "category": "Compute",
            "source": "invalid_source",
        },
    )
    assert bad_resp.status_code == 422
    detail = bad_resp.json()["detail"]
    assert isinstance(detail, list)
    assert len(detail) >= 1
