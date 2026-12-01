"""Headless Locust 2.24.0 HTTP controller for CloudPulse (Section 6).

Exposes /health, /swarm, /stop, and /stats/requests on port 8089 (private network only).
Uses Locust's official Environment + LocalRunner Python API so each run can
select an exact scenario class, pass X-CloudPulse-Run-Id, and lock host to
LOAD_TEST_TARGET_HOST.
"""

from __future__ import annotations

import json
import logging
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, Optional

from gevent import monkey

monkey.patch_all()

from locust.env import Environment  # noqa: E402
from locustfile import (  # noqa: E402
    CachedVsUncachedUser,
    CrudMixedUser,
    HealthBaselineUser,
    ReadHeavyUser,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("locust-controller")

SCENARIO_MAP = {
    "health_baseline": HealthBaselineUser,
    "read_heavy": ReadHeavyUser,
    "cached_vs_uncached": CachedVsUncachedUser,
    "crud_mixed": CrudMixedUser,
}

_lock = threading.Lock()
_env: Optional[Environment] = None
_runner_thread: Optional[threading.Thread] = None
_active_run_id: Optional[str] = None


def _start_swarm(payload: Dict[str, Any]) -> Dict[str, Any]:
    global _env, _runner_thread, _active_run_id

    target_host = os.environ.get("LOAD_TEST_TARGET_HOST", "http://frontend:80")
    scenario = payload.get("scenario", "read_heavy")
    user_cls = SCENARIO_MAP.get(scenario)
    if user_cls is None:
        raise ValueError(f"Unknown scenario: {scenario}")

    users = int(payload.get("users", 10))
    spawn_rate = int(payload.get("spawn_rate", 5))
    run_id = str(payload.get("run_id", ""))
    endpoint = str(payload.get("endpoint", "/api/data"))
    cache_enabled = bool(payload.get("cache_enabled", True))

    with _lock:
        if _env is not None and _env.runner is not None and _env.runner.state in ("spawning", "running"):
            raise RuntimeError("A Locust run is already active")

        os.environ["CP_CURRENT_RUN_ID"] = run_id
        os.environ["CP_CURRENT_ENDPOINT"] = endpoint
        os.environ["CP_CURRENT_CACHE"] = "true" if cache_enabled else "false"

        _active_run_id = run_id
        _env = Environment(user_classes=[user_cls], host=target_host)
        _env.create_local_runner()

        def _run() -> None:
            assert _env is not None and _env.runner is not None
            _env.runner.start(users, spawn_rate=spawn_rate)
            _env.runner.greenlet.join()

        _runner_thread = threading.Thread(target=_run, daemon=True)
        _runner_thread.start()

    return {"status": "started", "run_id": run_id, "host": target_host, "scenario": scenario}


def _stop_swarm() -> Dict[str, Any]:
    global _env
    with _lock:
        if _env is not None and _env.runner is not None:
            _env.runner.quit()
        return {"status": "stopped", "run_id": _active_run_id}


def _get_stats() -> Dict[str, Any]:
    with _lock:
        if _env is None or _env.runner is None:
            return {
                "state": "ready",
                "user_count": 0,
                "total_requests": 0,
                "failed_requests": 0,
                "current_rps": 0.0,
                "avg_response_time": 0.0,
                "min_response_time": 0.0,
                "max_response_time": 0.0,
                "p50": 0.0,
                "p95": 0.0,
                "p99": 0.0,
            }

        total = _env.stats.total
        return {
            "state": _env.runner.state,
            "user_count": _env.runner.user_count,
            "total_requests": int(total.num_requests),
            "failed_requests": int(total.num_failures),
            "current_rps": round(float(total.current_rps or 0.0), 2),
            "avg_response_time": round(float(total.avg_response_time or 0.0), 2),
            "min_response_time": round(float(total.min_response_time or 0.0), 2),
            "max_response_time": round(float(total.max_response_time or 0.0), 2),
            "p50": round(float(total.get_response_time_percentile(0.50) or 0.0), 2),
            "p95": round(float(total.get_response_time_percentile(0.95) or 0.0), 2),
            "p99": round(float(total.get_response_time_percentile(0.99) or 0.0), 2),
        }


class ControllerHandler(BaseHTTPRequestHandler):
    def _send_json(self, code: int, body: Dict[str, Any]) -> None:
        raw = json.dumps(body).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        return  # suppress noisy per-poll HTTP logs

    def do_GET(self) -> None:
        if self.path == "/health":
            self._send_json(200, {"status": "healthy"})
        elif self.path == "/stats/requests":
            self._send_json(200, _get_stats())
        else:
            self._send_json(404, {"detail": "Not found"})

    def do_POST(self) -> None:
        length = int(self.headers.get("Content-Length", "0") or "0")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            payload = json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            self._send_json(400, {"detail": "Invalid JSON"})
            return

        if self.path == "/swarm":
            try:
                res = _start_swarm(payload)
                self._send_json(200, res)
            except ValueError as exc:
                self._send_json(400, {"detail": str(exc)})
            except RuntimeError as exc:
                self._send_json(409, {"detail": str(exc)})
        elif self.path == "/stop":
            self._send_json(200, _stop_swarm())
        else:
            self._send_json(404, {"detail": "Not found"})


if __name__ == "__main__":
    port = int(os.environ.get("LOCUST_PORT", "8089"))
    server = ThreadingHTTPServer(("0.0.0.0", port), ControllerHandler)
    logger.info("CloudPulse Locust controller listening on 0.0.0.0:%d", port)
    server.serve_forever()
