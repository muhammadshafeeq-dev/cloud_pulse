"""Locust user classes for CloudPulse load-testing scenarios (Section 6).

Every request attaches `X-CloudPulse-Run-Id` so the backend can attribute
per-instance distribution, cache hits/misses, and DB activity to the run.
Target host comes strictly from LOAD_TEST_TARGET_HOST (never user-supplied).
"""

from __future__ import annotations

import os
import random
from typing import List

from locust import HttpUser, between, task


def _run_headers() -> dict[str, str]:
    headers: dict[str, str] = {}
    run_id = os.environ.get("CP_CURRENT_RUN_ID", "")
    if run_id:
        headers["X-CloudPulse-Run-Id"] = run_id
    return headers


def _auth_headers() -> dict[str, str]:
    headers = _run_headers()
    token = os.environ.get("CLOUDPULSE_ACCESS_TOKEN", "")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


class HealthBaselineUser(HttpUser):
    """Lightweight ALB health check baseline."""

    wait_time = between(0.1, 0.3)

    @task
    def hit_health(self) -> None:
        self.client.get("/api/health", headers=_run_headers(), name="/api/health")


class ReadHeavyUser(HttpUser):
    """Reads the configured endpoint (e.g. /api/data with ?cache=true|false)."""

    wait_time = between(0.1, 0.4)

    @task
    def hit_read(self) -> None:
        endpoint = os.environ.get("CP_CURRENT_ENDPOINT", "/api/data")
        cache_flag = os.environ.get("CP_CURRENT_CACHE", "true")
        if endpoint == "/api/data":
            url = f"/api/data?cache={cache_flag}"
        else:
            url = endpoint
        self.client.get(url, headers=_run_headers(), name=endpoint)


class CachedVsUncachedUser(HttpUser):
    """Alternates between /api/data/cached and /api/data/uncached."""

    wait_time = between(0.1, 0.4)

    @task(1)
    def hit_cached(self) -> None:
        self.client.get("/api/data/cached", headers=_run_headers(), name="/api/data/cached")

    @task(1)
    def hit_uncached(self) -> None:
        self.client.get("/api/data/uncached", headers=_run_headers(), name="/api/data/uncached")


class CrudMixedUser(HttpUser):
    """80% GET /api/test-records, 20% POST/PUT/DELETE (records tagged source=load_test)."""

    wait_time = between(0.2, 0.5)
    created_ids: List[int]

    def on_start(self) -> None:
        self.created_ids = []

    def on_stop(self) -> None:
        # Clean up any records created by this user during the run
        for rec_id in list(self.created_ids):
            try:
                self.client.delete(
                    f"/api/test-records/{rec_id}",
                    headers=_auth_headers(),
                    name="/api/test-records/{id}",
                )
            except Exception:
                pass
        self.created_ids.clear()

    @task(8)
    def list_records(self) -> None:
        self.client.get(
            "/api/test-records?page=1&limit=10",
            headers=_auth_headers(),
            name="/api/test-records",
        )

    @task(1)
    def create_record(self) -> None:
        resp = self.client.post(
            "/api/test-records",
            headers=_auth_headers(),
            json={
                "name": f"lt-rec-{random.randint(1000, 999999)}",
                "description": "Load test temporary record",
                "value": round(random.uniform(1.0, 500.0), 2),
                "category": "Compute",
                "source": "load_test",
            },
            name="/api/test-records",
        )
        if resp.status_code == 201:
            try:
                rec_id = resp.json().get("id")
                if rec_id is not None:
                    self.created_ids.append(int(rec_id))
            except Exception:
                pass

    @task(1)
    def update_or_delete_record(self) -> None:
        if not self.created_ids:
            return
        rec_id = self.created_ids[-1]
        if random.random() < 0.5:
            self.client.put(
                f"/api/test-records/{rec_id}",
                headers=_auth_headers(),
                json={"value": round(random.uniform(1.0, 500.0), 2)},
                name="/api/test-records/{id}",
            )
        else:
            resp = self.client.delete(
                f"/api/test-records/{rec_id}",
                headers=_auth_headers(),
                name="/api/test-records/{id}",
            )
            if resp.status_code in (200, 204, 404):
                try:
                    self.created_ids.remove(rec_id)
                except ValueError:
                    pass
