/**
 * CloudPulse payload normalizers (docs/api-contract.md).
 *
 * One function per payload. Only api.js and ws.js import this file; views read the
 * normalized result and never the raw wire payload.
 *
 * Rules
 * - Wire format is snake_case. A missing or wrongly typed field becomes null
 *   (statuses become 'unknown'), never a default number such as 0.
 * - Output keys match what state.js and the views already read: the state blocks
 *   (cluster, database, cache) are camelCase; everything else keeps the contract's
 *   snake_case names.
 * - Lists come over the wire as {items: [...]} and leave here as plain arrays
 *   (instances become a map keyed by id, which is what state.instances holds).
 * - Pure functions: no DOM, no state, no network.
 */

// ---------------------------------------------------------------------------
// Primitive helpers (private)
// ---------------------------------------------------------------------------

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const obj = (v) => (isObj(v) ? v : {});

/** Finite number or null. Strings are NOT coerced: '' or '12' must not turn into 0 or 12. */
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const int = (v) => (Number.isInteger(v) ? v : null);
const str = (v) => (typeof v === 'string' && v !== '' ? v : null);
const bool = (v) => (typeof v === 'boolean' ? v : null);

/** ISO string if it parses as a date, else null. Kept as a string; formatters accept it. */
const iso = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);

/** Epoch milliseconds from an ISO string, or null. */
const epochMs = (v) => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : t;
};

/** One of the allowed values, otherwise the fallback ('unknown' for statuses, null for others). */
const oneOf = (v, allowed, fallback = null) => (allowed.includes(v) ? v : fallback);

/** Read {items: [...]} (or null) as an array; anything else is an empty list. */
const items = (v) => (isObj(v) && Array.isArray(v.items) ? v.items : []);

const COMPONENT_STATUS = ['healthy', 'unhealthy', 'unknown'];
const INSTANCE_STATUS = ['healthy', 'unhealthy', 'unhealthy_forced', 'offline', 'unknown'];
const CACHE_OUTCOME = ['hit', 'miss', 'bypass'];
const DB_OUTCOME = ['ok', 'slow', 'error'];

// ---------------------------------------------------------------------------
// Health and identity
// ---------------------------------------------------------------------------

export function normalizeHealth(raw) {
  const r = obj(raw);
  return {
    status: oneOf(r.status, ['healthy', 'unhealthy'], 'unknown'),
    instance_id: str(r.instance_id),
    ts: iso(r.ts),
    error: str(r.error),
    remaining_s: num(r.remaining_s)
  };
}

export function normalizeHealthReady(raw) {
  const r = obj(raw);
  return {
    status: oneOf(r.status, ['ready', 'not_ready'], 'unknown'),
    instance_id: str(r.instance_id),
    ts: iso(r.ts),
    database: oneOf(r.database, ['connected', 'unavailable'], 'unknown'),
    redis: oneOf(r.redis, ['connected', 'unavailable'], 'unknown')
  };
}

export function normalizeInstanceInfo(raw) {
  const r = obj(raw);
  return {
    instance_id: str(r.instance_id),
    hostname: str(r.hostname),
    container_id: str(r.container_id),
    port: int(r.port),
    uptime_s: num(r.uptime_s),
    started_at: iso(r.started_at),
    ec2_instance_id: str(r.ec2_instance_id)
  };
}

// ---------------------------------------------------------------------------
// Instances
// ---------------------------------------------------------------------------

/** One instance (heartbeat). Same shape the instances view already reads. */
export function normalizeInstance(raw) {
  const r = obj(raw);
  return {
    id: str(r.id),
    hostname: str(r.hostname),
    container_id: str(r.container_id),
    port: int(r.port),
    ec2_instance_id: str(r.ec2_instance_id),
    status: oneOf(r.status, INSTANCE_STATUS, 'unknown'),
    uptime_s: num(r.uptime_s),
    requests_count: int(r.requests_count),
    avg_latency_ms: num(r.avg_latency_ms),
    rps: num(r.rps),
    cpu_percent: num(r.cpu_percent),
    last_heartbeat: iso(r.last_heartbeat),
    health_override: bool(r.health_override),
    remaining_s: int(r.remaining_s)
  };
}

/** A list of instance objects -> map keyed by id. Entries without an id are dropped. */
function instancesToMap(list) {
  const map = {};
  list.forEach((entry) => {
    const inst = normalizeInstance(entry);
    if (inst.id !== null) map[inst.id] = inst;
  });
  return map;
}

export function normalizeInstancesResponse(raw) {
  const r = obj(raw);
  return { generated_at: iso(r.generated_at), instances: instancesToMap(items(r)) };
}

// ---------------------------------------------------------------------------
// Cluster / database / cache blocks (state-shaped, camelCase)
// ---------------------------------------------------------------------------

export function normalizeCluster(raw) {
  if (!isObj(raw)) return null;
  return {
    totalRequests: int(raw.total_requests),
    successRequests: int(raw.success_requests),
    failedRequests: int(raw.failed_requests),
    rps: num(raw.rps),
    avgLatencyMs: num(raw.avg_latency_ms),
    minLatencyMs: num(raw.min_latency_ms),
    maxLatencyMs: num(raw.max_latency_ms),
    p95LatencyMs: num(raw.p95_latency_ms),
    activeBackendsCount: int(raw.active_backends_count),
    totalBackendsCount: int(raw.total_backends_count),
    dbStatus: oneOf(raw.db_status, COMPONENT_STATUS, 'unknown'),
    dbLatencyMs: num(raw.db_latency_ms),
    redisStatus: oneOf(raw.redis_status, COMPONENT_STATUS, 'unknown'),
    redisLatencyMs: num(raw.redis_latency_ms),
    activeLoadTest: str(raw.active_load_test)
  };
}

function normalizeDbApp(raw) {
  const r = obj(raw);
  const ops = obj(r.operations);
  return {
    totalQueries: int(r.total_queries),
    successCount: int(r.success_count),
    failureCount: int(r.failure_count),
    avgDurationMs: num(r.avg_duration_ms),
    slowQueriesCount: int(r.slow_queries_count),
    operations: { select: int(ops.select), insert: int(ops.insert), update: int(ops.update), delete: int(ops.delete) },
    slowQueriesList: items(r.slow_queries).map((q) => ({
      ts: iso(obj(q).ts),
      operation: str(obj(q).operation),
      duration_ms: num(obj(q).duration_ms),
      sql: str(obj(q).sql)
    }))
  };
}

function normalizePgNative(raw) {
  const r = obj(raw);
  return {
    activeConnections: int(r.active_connections),
    transactionsCommitted: int(r.transactions_committed),
    transactionsRolledBack: int(r.transactions_rolled_back),
    blocksHit: int(r.blocks_hit),
    blocksRead: int(r.blocks_read),
    cacheHitRatioPct: num(r.cache_hit_ratio_pct),
    tuplesReturned: int(r.tuples_returned)
  };
}

/** {app, pg_native} -> {appMetrics, pgNative}. Null when the server sent no block at all. */
export function normalizeDatabase(raw) {
  if (!isObj(raw)) return null;
  return { appMetrics: normalizeDbApp(raw.app), pgNative: normalizePgNative(raw.pg_native) };
}

function normalizeCacheApp(raw) {
  const r = obj(raw);
  return {
    hits: int(r.hits),
    misses: int(r.misses),
    bypasses: int(r.bypasses),
    hitRatioPct: num(r.hit_ratio_pct),
    avgResponseTimeMs: num(r.avg_response_time_ms),
    cachedKeysCount: int(r.cached_keys_count)
  };
}

function normalizeRedisNative(raw) {
  const r = obj(raw);
  return {
    version: str(r.version),
    usedMemoryHuman: str(r.used_memory_human),
    peakMemoryHuman: str(r.peak_memory_human),
    connectedClients: int(r.connected_clients),
    totalKeyspaceHits: int(r.total_keyspace_hits),
    totalKeyspaceMisses: int(r.total_keyspace_misses),
    evictedKeys: int(r.evicted_keys)
  };
}

/** {app, redis_native} -> {appMetrics, redisNative}. Null when the server sent no block at all. */
export function normalizeCache(raw) {
  if (!isObj(raw)) return null;
  return { appMetrics: normalizeCacheApp(raw.app), redisNative: normalizeRedisNative(raw.redis_native) };
}

export function normalizeDatabaseHealth(raw) {
  const r = obj(raw);
  return {
    status: oneOf(r.status, COMPONENT_STATUS, 'unknown'),
    latency_ms: num(r.latency_ms),
    active_connections: int(r.active_connections),
    checked_at: iso(r.checked_at)
  };
}

export function normalizeCacheHealth(raw) {
  const r = obj(raw);
  return {
    status: oneOf(r.status, COMPONENT_STATUS, 'unknown'),
    latency_ms: num(r.latency_ms),
    checked_at: iso(r.checked_at)
  };
}

// ---------------------------------------------------------------------------
// /api/metrics*
// ---------------------------------------------------------------------------

export function normalizeMetrics(raw) {
  const r = obj(raw);
  return {
    range: oneOf(r.range, ['5m', '15m', '1h']),
    generated_at: iso(r.generated_at),
    cluster: normalizeCluster(r.cluster),
    instances: isObj(r.instances) ? instancesToMap(items(r.instances)) : null,
    database: normalizeDatabase(r.database),
    cache: normalizeCache(r.cache)
  };
}

export function normalizeMetricsRequests(raw) {
  const r = obj(raw);
  return {
    range: oneOf(r.range, ['5m', '15m', '1h']),
    generated_at: iso(r.generated_at),
    bucket_s: int(r.bucket_s),
    items: items(r).map((b) => ({
      ts: iso(obj(b).ts),
      total: int(obj(b).total),
      ok: int(obj(b).ok),
      error: int(obj(b).error),
      avg_ms: num(obj(b).avg_ms),
      p95_ms: num(obj(b).p95_ms)
    }))
  };
}

export function normalizeMetricsInstances(raw) {
  const r = obj(raw);
  return {
    range: oneOf(r.range, ['5m', '15m', '1h']),
    generated_at: iso(r.generated_at),
    items: items(r).map((s) => ({
      instance_id: str(obj(s).instance_id),
      total: int(obj(s).total),
      ok: int(obj(s).ok),
      error: int(obj(s).error),
      avg_ms: num(obj(s).avg_ms),
      p95_ms: num(obj(s).p95_ms),
      rps: num(obj(s).rps)
    }))
  };
}

export function normalizeMetricsDatabase(raw) {
  const r = obj(raw);
  const block = normalizeDatabase({ app: r.app, pg_native: r.pg_native });
  return {
    range: oneOf(r.range, ['5m', '15m', '1h']),
    generated_at: iso(r.generated_at),
    bucket_s: int(r.bucket_s),
    appMetrics: block.appMetrics,
    pgNative: block.pgNative,
    series: items(r.series).map((b) => ({
      ts: iso(obj(b).ts),
      queries: int(obj(b).queries),
      failures: int(obj(b).failures),
      avg_ms: num(obj(b).avg_ms)
    }))
  };
}

export function normalizeMetricsCache(raw) {
  const r = obj(raw);
  const block = normalizeCache({ app: r.app, redis_native: r.redis_native });
  return {
    range: oneOf(r.range, ['5m', '15m', '1h']),
    generated_at: iso(r.generated_at),
    bucket_s: int(r.bucket_s),
    appMetrics: block.appMetrics,
    redisNative: block.redisNative,
    series: items(r.series).map((b) => ({
      ts: iso(obj(b).ts),
      hits: int(obj(b).hits),
      misses: int(obj(b).misses),
      bypasses: int(obj(b).bypasses)
    }))
  };
}

export function normalizeCacheClear(raw) {
  const r = obj(raw);
  return { deleted_keys: int(r.deleted_keys), cleared_at: iso(r.cleared_at) };
}

export function normalizeMetricsReset(raw) {
  const r = obj(raw);
  return { deleted_keys: int(r.deleted_keys), reset_at: iso(r.reset_at) };
}

// ---------------------------------------------------------------------------
// Workload data and records
// ---------------------------------------------------------------------------

export function normalizeData(raw) {
  const r = obj(raw);
  return {
    message: str(r.message),
    count: int(r.count),
    execution_ms: num(r.execution_ms),
    cache: oneOf(r.cache, CACHE_OUTCOME),
    categories: (Array.isArray(r.categories) ? r.categories : []).map((c) => ({
      category: str(obj(c).category),
      record_count: int(obj(c).record_count),
      avg_value: num(obj(c).avg_value)
    }))
  };
}

export function normalizeRecord(raw) {
  const r = obj(raw);
  return {
    id: int(r.id),
    name: str(r.name),
    description: str(r.description),
    value: num(r.value),
    category: str(r.category),
    source: oneOf(r.source, ['seed', 'manual', 'load_test']),
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at)
  };
}

export function normalizeRecordList(raw) {
  const r = obj(raw);
  return {
    items: items(r).map(normalizeRecord),
    total: int(r.total),
    page: int(r.page),
    limit: int(r.limit)
  };
}

// ---------------------------------------------------------------------------
// Load tests
// ---------------------------------------------------------------------------

/** Live run (status endpoint and WebSocket loadtest_update). */
export function normalizeLoadTestRun(raw) {
  if (!isObj(raw)) return null;
  return {
    id: str(raw.id),
    status: str(raw.status) ?? 'unknown',
    scenario: str(raw.scenario),
    endpoint: str(raw.endpoint),
    method: str(raw.method),
    users: int(raw.users),
    spawn_rate: int(raw.spawn_rate),
    duration_s: int(raw.duration_s),
    cache_enabled: bool(raw.cache_enabled),
    comparison_group_id: str(raw.comparison_group_id),
    started_at: iso(raw.started_at),
    elapsed_s: num(raw.elapsed_s),
    current_users: int(raw.current_users),
    current_rps: num(raw.current_rps),
    total_requests: int(raw.total_requests),
    successful_requests: int(raw.successful_requests),
    failed_requests: int(raw.failed_requests),
    client_avg_ms: num(raw.client_avg_ms),
    server_avg_ms: num(raw.server_avg_ms),
    cache_hits: int(raw.cache_hits),
    cache_misses: int(raw.cache_misses)
  };
}

function normalizeLoadTestResult(raw) {
  if (!isObj(raw)) return null;
  const ts = obj(raw.timeseries);
  const perInstance = isObj(raw.per_instance)
    ? Object.fromEntries(Object.entries(raw.per_instance).map(([k, v]) => [k, int(v)]))
    : null;
  return {
    id: str(raw.id),
    run_id: str(raw.run_id),
    total_requests: int(raw.total_requests),
    failed_requests: int(raw.failed_requests),
    client_avg_ms: num(raw.client_avg_ms),
    client_min_ms: num(raw.client_min_ms),
    client_max_ms: num(raw.client_max_ms),
    client_p50_ms: num(raw.client_p50_ms),
    client_p95_ms: num(raw.client_p95_ms),
    client_p99_ms: num(raw.client_p99_ms),
    server_avg_ms: num(raw.server_avg_ms),
    rps_avg: num(raw.rps_avg),
    rps_peak: num(raw.rps_peak),
    per_instance: perInstance,
    cache_hits: int(raw.cache_hits),
    cache_misses: int(raw.cache_misses),
    db_queries: int(raw.db_queries),
    db_avg_ms: num(raw.db_avg_ms),
    timeseries: isObj(raw.timeseries)
      ? {
          interval_s: int(ts.interval_s),
          items: items(ts).map((p) => ({
            t_s: int(obj(p).t_s),
            users: int(obj(p).users),
            rps: num(obj(p).rps),
            client_avg_ms: num(obj(p).client_avg_ms),
            server_avg_ms: num(obj(p).server_avg_ms),
            failures: int(obj(p).failures)
          }))
        }
      : null
  };
}

/** A stored run with its embedded result (history list). */
export function normalizeLoadTestRunWithResult(raw) {
  const r = obj(raw);
  return {
    id: str(r.id),
    scenario: str(r.scenario),
    endpoint: str(r.endpoint),
    method: str(r.method),
    users: int(r.users),
    spawn_rate: int(r.spawn_rate),
    duration_s: int(r.duration_s),
    cache_enabled: bool(r.cache_enabled),
    comparison_group_id: str(r.comparison_group_id),
    status: str(r.status) ?? 'unknown',
    stop_reason: str(r.stop_reason),
    started_at: iso(r.started_at),
    ended_at: iso(r.ended_at),
    config: isObj(r.config) ? r.config : null,
    result: normalizeLoadTestResult(r.result)
  };
}

export function normalizeLoadTestStart(raw) {
  const r = obj(raw);
  return { run_id: str(r.run_id), status: str(r.status) ?? 'unknown', started_at: iso(r.started_at) };
}

export function normalizeLoadTestStop(raw) {
  const r = obj(raw);
  return { run_id: str(r.run_id), status: str(r.status) ?? 'unknown', stop_reason: str(r.stop_reason) };
}

export function normalizeLoadTestStatus(raw) {
  const r = obj(raw);
  return { running: r.running === true, run: normalizeLoadTestRun(r.run) };
}

export function normalizeLoadTestResults(raw) {
  const r = obj(raw);
  return {
    items: items(r).map(normalizeLoadTestRunWithResult),
    total: int(r.total),
    page: int(r.page),
    limit: int(r.limit)
  };
}

export function normalizeLoadTestConfig(raw) {
  const r = obj(raw);
  const limits = obj(r.limits);
  const defaults = obj(r.defaults);
  return {
    target_host: str(r.target_host),
    scenarios: (Array.isArray(r.scenarios) ? r.scenarios : []).filter((s) => typeof s === 'string'),
    endpoints: items(r.endpoints).map((e) => ({
      endpoint: str(obj(e).endpoint),
      methods: (Array.isArray(obj(e).methods) ? obj(e).methods : []).filter((m) => typeof m === 'string')
    })),
    limits: {
      max_users: int(limits.max_users),
      max_spawn_rate: int(limits.max_spawn_rate),
      max_duration_s: int(limits.max_duration_s),
      max_concurrent_runs: int(limits.max_concurrent_runs),
      cooldown_s: int(limits.cooldown_s)
    },
    defaults: {
      users: int(defaults.users),
      spawn_rate: int(defaults.spawn_rate),
      duration_s: int(defaults.duration_s),
      cache_enabled: bool(defaults.cache_enabled)
    }
  };
}

// ---------------------------------------------------------------------------
// CloudWatch and admin
// ---------------------------------------------------------------------------

export function normalizeCloudWatch(raw) {
  const r = obj(raw);
  const sm = r.summary;
  return {
    is_aws: r.is_aws === true,
    region: str(r.region),
    generated_at: iso(r.generated_at),
    period_s: int(r.period_s),
    summary: isObj(sm)
      ? {
          cpu_utilization: num(sm.cpu_utilization),
          request_count: int(sm.request_count),
          target_response_time_s: num(sm.target_response_time_s),
          network_out_bytes: num(sm.network_out_bytes)
        }
      : null,
    targets: items(r.targets).map((t) => ({
      instance_id: str(obj(t).instance_id),
      port: int(obj(t).port),
      state: str(obj(t).state),
      reason: str(obj(t).reason),
      health_check_path: str(obj(t).health_check_path)
    }))
  };
}

export function normalizeHealthToggle(raw) {
  const r = obj(raw);
  return {
    status: oneOf(r.status, ['healthy', 'failing_simulated'], 'unknown'),
    message: str(r.message),
    instance_id: str(r.instance_id),
    duration_s: int(r.duration_s),
    expires_at: iso(r.expires_at)
  };
}

// ---------------------------------------------------------------------------
// WebSocket messages
// ---------------------------------------------------------------------------

/** One sampled request event. `timestamp` (epoch ms) is added for sorting and formatTime. */
export function normalizeRequestSample(raw) {
  const r = obj(raw);
  const ts = iso(r.ts);
  return {
    request_id: str(r.request_id),
    ts,
    timestamp: epochMs(ts),
    method: str(r.method),
    path: str(r.path),
    status: int(r.status),
    duration_ms: num(r.duration_ms),
    instance_id: str(r.instance_id),
    cache_status: oneOf(r.cache_status, CACHE_OUTCOME),
    db_status: oneOf(r.db_status, DB_OUTCOME),
    run_id: str(r.run_id)
  };
}

export function normalizeWsAuthOk(raw) {
  const r = obj(raw);
  return { type: 'auth_ok', ts: iso(r.ts), instanceId: str(r.instance_id) };
}

export function normalizeWsPong(raw) {
  return { type: 'pong', ts: iso(obj(raw).ts) };
}

export function normalizeWsMetrics(raw) {
  const r = obj(raw);
  return {
    type: 'metrics',
    ts: iso(r.ts),
    cluster: normalizeCluster(r.cluster),
    database: normalizeDatabase(r.database),
    cache: normalizeCache(r.cache)
  };
}

export function normalizeWsInstances(raw) {
  const r = obj(raw);
  return { type: 'instances', ts: iso(r.ts), instances: instancesToMap(items(r)) };
}

export function normalizeWsRequestsSample(raw) {
  const r = obj(raw);
  return {
    type: 'requests_sample',
    ts: iso(r.ts),
    items: items(r).map(normalizeRequestSample),
    totalGlobal: int(r.total_global)
  };
}

export function normalizeWsLoadtestUpdate(raw) {
  const r = obj(raw);
  return { type: 'loadtest_update', ts: iso(r.ts), run: normalizeLoadTestRun(r.run) };
}

const WS_NORMALIZERS = {
  auth_ok: normalizeWsAuthOk,
  pong: normalizeWsPong,
  metrics: normalizeWsMetrics,
  instances: normalizeWsInstances,
  requests_sample: normalizeWsRequestsSample,
  loadtest_update: normalizeWsLoadtestUpdate
};

/** Route a parsed WebSocket frame to its normalizer. Unknown or malformed frames -> null. */
export function normalizeWsMessage(raw) {
  if (!isObj(raw) || typeof raw.type !== 'string') return null;
  const fn = WS_NORMALIZERS[raw.type];
  return fn ? fn(raw) : null;
}
