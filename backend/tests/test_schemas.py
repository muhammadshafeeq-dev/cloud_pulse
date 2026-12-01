"""Contract tests: every example in docs/api-contract.md must validate against its schema.

Each example is preceded by a marker line:  <!-- example: <module>.<Class> -->
The marker names the schema in backend/app/schemas/<module>.py.
"""

import importlib
import json
import re
from pathlib import Path
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

CONTRACT = Path(__file__).resolve().parents[2] / "docs" / "api-contract.md"
EXAMPLE_RE = re.compile(r"<!-- example: (\w+)\.(\w+) -->\s*```json\n(.*?)\n```", re.S)
ISO_UTC_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$")
SNAKE_RE = re.compile(r"^[a-z][a-z0-9_]*$")
DURATION_WORDS = ("latency", "duration", "uptime", "elapsed", "response_time",
                  "cooldown", "interval", "execution", "remaining")
# Keys whose children are data (instance ids, ...), not field names.
DATA_KEYED = {"per_instance"}


def load_examples():
    text = CONTRACT.read_text(encoding="utf-8")
    return [(m.group(1), m.group(2), json.loads(m.group(3))) for m in EXAMPLE_RE.finditer(text)]


EXAMPLES = load_examples()


def _schema(module, cls):
    mod = importlib.import_module(f"backend.app.schemas.{module}")
    return getattr(mod, cls)


def _walk(node, path=""):
    """Yield (key, value, path) for every dict entry, skipping data-keyed maps."""
    if isinstance(node, dict):
        for key, value in node.items():
            yield key, value, f"{path}.{key}"
            if key in DATA_KEYED:
                continue
            yield from _walk(value, f"{path}.{key}")
    elif isinstance(node, list):
        for i, item in enumerate(node):
            yield from _walk(item, f"{path}[{i}]")


def test_contract_has_examples():
    assert len(EXAMPLES) >= 30


@pytest.mark.parametrize("module,cls,payload", EXAMPLES, ids=[f"{m}.{c}-{i}" for i, (m, c, _) in enumerate(EXAMPLES)])
def test_example_validates(module, cls, payload):
    _schema(module, cls).model_validate(payload)


@pytest.mark.parametrize("module,cls,payload", EXAMPLES, ids=[f"{m}.{c}-{i}" for i, (m, c, _) in enumerate(EXAMPLES)])
def test_example_follows_conventions(module, cls, payload):
    assert isinstance(payload, dict), "top level must be an object (lists are wrapped)"
    for key, value, path in _walk(payload):
        assert SNAKE_RE.match(key), f"{path}: key is not snake_case"
        if key == "ts" or key.endswith("_at") or key == "last_heartbeat":
            if value is not None:
                assert ISO_UTC_RE.match(value), f"{path}: not ISO-8601 UTC with Z"
        if any(word in key for word in DURATION_WORDS):
            assert key.endswith("_ms") or key.endswith("_s"), f"{path}: duration needs a unit suffix"


def test_every_endpoint_response_has_an_example():
    covered = {cls for _, cls, _ in EXAMPLES}
    required = {
        "HealthResponse", "ReadyResponse", "InstanceInfo", "InstancesResponse", "DatabaseHealth",
        "CacheHealth", "DataResponse", "RecordListResponse", "RecordCreate", "RecordResponse",
        "RecordUpdate", "MetricsResponse", "MetricsRequestsResponse", "MetricsInstancesResponse",
        "MetricsDatabaseResponse", "MetricsCacheResponse", "CacheClearResponse",
        "MetricsResetResponse", "LoadTestStartRequest", "LoadTestStartResponse",
        "LoadTestStopResponse", "LoadTestStatusResponse", "LoadTestResultsResponse",
        "LoadTestConfigResponse", "CloudWatchResponse", "HealthToggleRequest",
        "HealthToggleResponse", "ErrorResponse",
        "WsAuth", "WsAuthOk", "WsPing", "WsPong", "WsMetrics", "WsInstances",
        "WsRequestsSample", "WsLoadtestUpdate",
    }
    assert required <= covered, f"missing examples: {sorted(required - covered)}"


def test_every_endpoint_row_is_in_the_contract():
    text = CONTRACT.read_text(encoding="utf-8")
    for needle in [
        "`/api/health`", "`/api/health/ready`", "`/api/instance-info`", "`/api/instances`",
        "`/api/database/health`", "`/api/cache/health`", "`/api/data`", "`/api/data/cached`",
        "`/api/data/uncached`", "`/api/test-records`", "`/api/test-records/{id}`", "`/api/metrics`",
        "`/api/metrics/requests`", "`/api/metrics/instances`", "`/api/metrics/database`",
        "`/api/metrics/cache`", "`/api/cache/clear`", "`/api/metrics/reset`",
        "`/api/load-tests/start`", "`/api/load-tests/stop`", "`/api/load-tests/status`",
        "`/api/load-tests/results`", "`/api/load-tests/config`", "`/api/cloudwatch/summary`",
        "`/api/admin/health-toggle`", "`/ws/metrics`",
    ]:
        assert needle in text, f"endpoint {needle} missing from contract table"


# --- negative tests: the schemas must actually reject drift ------------------

def test_camel_case_key_is_rejected():
    from backend.app.schemas.metric import ClusterMetrics
    with pytest.raises(ValidationError):
        ClusterMetrics.model_validate({"totalRequests": 1})


def test_unknown_values_stay_null_not_zero():
    from backend.app.schemas.metric import ClusterMetrics, InstanceMetrics
    c = ClusterMetrics()
    assert c.total_requests is None and c.rps is None and c.db_status == "unknown"
    i = InstanceMetrics(id="backend-a")
    assert i.requests_count is None and i.cpu_percent is None and i.status == "unknown"


def test_pagination_shape():
    from backend.app.schemas.loadtest import LoadTestResultsResponse
    from backend.app.schemas.record import RecordListResponse
    for model in (RecordListResponse, LoadTestResultsResponse):
        assert list(model.model_fields) == ["items", "total", "page", "limit"]


def test_health_toggle_limits():
    from backend.app.schemas.health import HealthToggleRequest
    assert HealthToggleRequest().duration_s == 120
    with pytest.raises(ValidationError):
        HealthToggleRequest(duration_s=601)
    with pytest.raises(ValidationError):
        HealthToggleRequest(duration_s=-1)


def test_record_create_validation():
    from backend.app.schemas.record import RecordCreate
    with pytest.raises(ValidationError):
        RecordCreate(name="", value=1.0, category="x")
    with pytest.raises(ValidationError):
        RecordCreate(name="a", value=1.0, category="x", source="bogus")


def test_loadtest_start_rejects_unknown_scenario_and_host():
    from backend.app.schemas.loadtest import LoadTestStartRequest
    with pytest.raises(ValidationError):
        LoadTestStartRequest(scenario="nope", endpoint="/api/data")
    with pytest.raises(ValidationError):  # users can never choose the host
        LoadTestStartRequest.model_validate({"scenario": "read_heavy", "endpoint": "/api/data", "host": "http://evil"})


def test_result_maps_current_db_column_names():
    """The ORM row still uses totals/avg_ms/...; the schema exposes contract names."""
    from backend.app.schemas.loadtest import LoadTestResultResponse
    row = SimpleNamespace(
        id="0a7d6c1e-3b52-4e0d-8d41-9c2b7e5f1a22", run_id="5f1c2a9e-8f0b-4a53-9a3e-2f6f4d1c7b10",
        totals=10, avg_ms=1.0, min_ms=0.5, max_ms=2.0, p50_ms=1.0, p95_ms=1.8, p99_ms=1.9,
        rps_avg=5.0, rps_peak=6.0, per_instance={"backend-a": 10}, cache_hits=1, cache_misses=2,
        db_queries=3, db_avg_ms=0.4, timeseries=None,
    )
    out = LoadTestResultResponse.model_validate(row)
    assert out.total_requests == 10 and out.client_avg_ms == 1.0
    assert out.server_avg_ms is None and out.failed_requests is None  # no column yet -> null


def test_error_shapes():
    from backend.app.schemas.common import ErrorResponse
    ErrorResponse.model_validate({"detail": "x"})
    ErrorResponse.model_validate({"detail": [{"loc": ["body", 0], "msg": "m", "type": "t", "input": 1}]})
    with pytest.raises(ValidationError):
        ErrorResponse.model_validate({"message": "wrong key"})


def test_ws_constants():
    from backend.app.schemas.ws import WS_AUTH_TIMEOUT_S, WS_CLOSE_UNAUTHORIZED
    assert WS_CLOSE_UNAUTHORIZED == 4401 and WS_AUTH_TIMEOUT_S == 5
