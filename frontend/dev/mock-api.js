/**
 * CloudPulse DEMO / PREVIEW DATA  (development aid only)
 *
 * Loaded by app.js ONLY when the page URL has ?demo=1. Everything in this file is
 * SIMULATED and must never appear in a normal page load. app.js shows a permanent
 * "DEMO DATA" banner while it is active; leaving demo reloads the page so the
 * state starts empty again.
 *
 * It works by replacing api.request() with canned answers in the WIRE shapes of
 * docs/api-contract.md (snake_case, ISO-8601 UTC, lists wrapped in {items}).
 * api.js then normalizes them exactly like real responses, so the demo exercises
 * the same code path as a real backend. api.js itself contains no mock code.
 */

const nowIso = () => new Date().toISOString();

const DEMO_INSTANCE_ID = 'backend-a';

const demoInstances = () => [
  {
    id: 'backend-a', hostname: 'cloudpulse-app-a', container_id: 'c8f12a149', port: 8001,
    ec2_instance_id: null, status: 'healthy', uptime_s: 7200, requests_count: 14205,
    avg_latency_ms: 18.2, rps: 84.5, cpu_percent: 24.1, last_heartbeat: nowIso()
  },
  {
    id: 'backend-b', hostname: 'cloudpulse-app-b', container_id: 'e499d07b2', port: 8002,
    ec2_instance_id: null, status: 'healthy', uptime_s: 7200, requests_count: 13980,
    avg_latency_ms: 19.1, rps: 82.1, cpu_percent: 26.4, last_heartbeat: nowIso()
  }
];

const demoCluster = () => ({
  total_requests: 28185, success_requests: 28160, failed_requests: 25, rps: 166.6,
  avg_latency_ms: 18.6, min_latency_ms: 1.2, max_latency_ms: 142.0, p95_latency_ms: 28.5,
  active_backends_count: 2, total_backends_count: 2,
  db_status: 'healthy', db_latency_ms: 1.4, redis_status: 'healthy', redis_latency_ms: 0.8,
  active_load_test: null
});

const demoDbApp = () => ({
  total_queries: 9735, success_count: 9735, failure_count: 0, avg_duration_ms: 1.9,
  slow_queries_count: 2,
  operations: { select: 9285, insert: 350, update: 80, delete: 20 },
  slow_queries: { items: [] }
});

const demoCacheApp = () => ({
  hits: 18450, misses: 450, bypasses: 9285, hit_ratio_pct: 97.6,
  avg_response_time_ms: 1.8, cached_keys_count: 14
});

const demoDatabase = () => ({ app: demoDbApp(), pg_native: null });
const demoCache = () => ({ app: demoCacheApp(), redis_native: null });


const AGGREGATES = [
  { category: 'Compute', record_count: 25000, avg_value: 51.3 },
  { category: 'Database', record_count: 25000, avg_value: 49.8 }
];

function mockResponse(endpoint, options = {}) {
  const path = String(endpoint).split('?')[0];
  const method = String(options.method || 'GET').toUpperCase();
  const reply = (data, cacheStatus = 'bypass', instanceId = DEMO_INSTANCE_ID) => ({ data, instanceId, cacheStatus });

  // /api/test-records/{id}: PUT returns the record, DELETE has no body (204).
  if (path.startsWith('/api/test-records/')) {
    if (method === 'DELETE') return { data: null, instanceId: DEMO_INSTANCE_ID, cacheStatus: 'bypass' };
    return reply({
      id: Number(path.split('/').pop()) || null, name: 'Demo record', description: null, value: 1.0,
      category: 'Demo', source: 'manual', created_at: nowIso(), updated_at: nowIso()
    });
  }

  switch (path) {
    case '/api/health':
      return reply({ status: 'healthy', instance_id: DEMO_INSTANCE_ID, ts: nowIso(), error: null, remaining_s: null });
    case '/api/health/ready':
      return reply({ status: 'ready', instance_id: DEMO_INSTANCE_ID, ts: nowIso(), database: 'connected', redis: 'connected' });
    case '/api/instance-info':
      return reply({
        instance_id: DEMO_INSTANCE_ID, hostname: 'cloudpulse-app-a', container_id: 'c8f12a149', port: 8001,
        uptime_s: 7200, started_at: new Date(Date.now() - 7200 * 1000).toISOString(), ec2_instance_id: null
      });
    case '/api/instances':
      return reply({ generated_at: nowIso(), items: demoInstances() });
    case '/api/database/health':
      return reply({ status: 'healthy', latency_ms: 1.4, active_connections: null, checked_at: nowIso() });
    case '/api/cache/health':
      return reply({ status: 'healthy', latency_ms: 0.8, checked_at: nowIso() });

    case '/api/metrics':
      return reply({
        range: '5m', generated_at: nowIso(), cluster: demoCluster(),
        instances: { items: demoInstances() }, database: demoDatabase(), cache: demoCache()
      });
    case '/api/metrics/requests':
      return reply({ range: '5m', generated_at: nowIso(), bucket_s: 10, items: [] });
    case '/api/metrics/instances':
      return reply({ range: '5m', generated_at: nowIso(), items: [] });
    case '/api/metrics/database':
      return reply({ range: '5m', generated_at: nowIso(), bucket_s: 10, app: demoDbApp(), pg_native: null, series: { items: [] } });
    case '/api/metrics/cache':
      return reply({ range: '5m', generated_at: nowIso(), bucket_s: 10, app: demoCacheApp(), redis_native: null, series: { items: [] } });

    case '/api/data':
    case '/api/data/cached':
      return reply({ message: 'Aggregated test_records', count: 50000, execution_ms: 1.8, cache: 'hit', categories: AGGREGATES }, 'hit');
    case '/api/data/uncached':
      return reply({ message: 'Aggregated test_records', count: 50000, execution_ms: 124.5, cache: 'bypass', categories: AGGREGATES }, 'bypass', 'backend-b');

    case '/api/test-records': {
      if (method === 'POST') {
        return reply({
          id: 4, name: 'Demo record', description: null, value: 1.0, category: 'Demo',
          source: 'manual', created_at: nowIso(), updated_at: null
        });
      }
      return reply({
        items: [
          { id: 1, name: 'Cloud Cluster Alpha', description: 'Primary distributed node set', value: 94.2, category: 'Compute', source: 'seed', created_at: nowIso(), updated_at: null },
          { id: 2, name: 'Cache Layer Bravo', description: 'Redis volatile-lru hot cache', value: 12.5, category: 'Cache', source: 'seed', created_at: nowIso(), updated_at: null },
          { id: 3, name: 'PG Connection Pool', description: 'Asyncpg pool with 10 max connections', value: 8.0, category: 'Database', source: 'manual', created_at: nowIso(), updated_at: null }
        ],
        total: 3, page: 1, limit: 10
      });
    }

    case '/api/cache/clear':
      return reply({ deleted_keys: 0, cleared_at: nowIso() });
    case '/api/metrics/reset':
      return reply({ deleted_keys: 0, reset_at: nowIso() });

    case '/api/load-tests/start':
      return reply({ run_id: null, status: 'starting', started_at: nowIso() });
    case '/api/load-tests/stop':
      return reply({ run_id: null, status: 'stopped', stop_reason: 'user' });
    case '/api/load-tests/status':
      return reply({ running: false, run: null });
    case '/api/load-tests/results':
      return reply({ items: [], total: 0, page: 1, limit: 10 });
    case '/api/load-tests/config':
      return reply({
        target_host: null,
        scenarios: ['health_baseline', 'read_heavy', 'cached_vs_uncached', 'crud_mixed'],
        endpoints: {
          items: [
            { endpoint: '/api/health', methods: ['GET'] },
            { endpoint: '/api/data', methods: ['GET'] },
            { endpoint: '/api/data/cached', methods: ['GET'] },
            { endpoint: '/api/data/uncached', methods: ['GET'] },
            { endpoint: '/api/test-records', methods: ['GET', 'POST'] }
          ]
        },
        limits: { max_users: 200, max_spawn_rate: 20, max_duration_s: 300, max_concurrent_runs: 1, cooldown_s: 10 },
        defaults: { users: 10, spawn_rate: 5, duration_s: 60, cache_enabled: true }
      });

    case '/api/cloudwatch/summary':
      // Demo mode never pretends to be AWS.
      return reply({ is_aws: false, region: null, generated_at: nowIso(), period_s: null, summary: null, targets: { items: [] } });

    case '/api/admin/health-toggle':
      return reply({
        status: 'healthy', message: 'Demo mode: no real target was changed',
        instance_id: DEMO_INSTANCE_ID, duration_s: null, expires_at: null
      });

    default:
      // Unknown endpoint: say so instead of inventing a payload.
      throw Object.assign(new Error(`Demo mode has no canned answer for ${method} ${path}`), { status: 404 });
  }
}

let demoApi = null;

/** Replace the network layer with canned responses. */
export function installDemoApi(api) {
  demoApi = api;
  api.request = async (endpoint, options) => mockResponse(endpoint, options);
}

/**
 * Fill the global state with simulated values.
 * Cluster, instances, database and cache come from the same wire payloads as
 * above, through api.js (so normalization is exercised). Sampled requests have no
 * REST endpoint, so they are written directly in the shape ws.js produces.
 */
export async function populateDemoState(state) {
  try {
    const { data } = await demoApi.getMetrics('5m');
    if (data.cluster) state.update('cluster', data.cluster);
    if (data.instances) state.set('instances', data.instances);
    if (data.database) state.update('database', data.database);
    if (data.cache) state.update('cache', data.cache);
  } catch (err) {
    console.warn('Demo state could not be filled:', err);
  }

  const t = Date.now();
  const sample = (request_id, ageMs, instance_id, method, path, status, duration_ms, cache_status, db_status) => ({
    request_id, ts: new Date(t - ageMs).toISOString(), timestamp: t - ageMs,
    instance_id, method, path, status, duration_ms, cache_status, db_status, run_id: null
  });
  state.update('requests', {
    items: [
      sample('d9a1f28b', 500, 'backend-a', 'GET', '/api/data/cached', 200, 1.8, 'hit', null),
      sample('b7c3e41a', 1200, 'backend-b', 'GET', '/api/data', 200, 19.4, 'bypass', 'ok'),
      sample('f21a8d0c', 2100, 'backend-a', 'GET', '/api/data/uncached', 200, 124.5, 'miss', 'slow'),
      sample('a05f3b79', 3400, 'backend-b', 'POST', '/api/test-records', 201, 8.2, 'bypass', 'ok'),
      sample('3c8e9b14', 4200, 'backend-a', 'GET', '/api/health', 200, 0.6, 'bypass', null)
    ],
    totalSampled: 5,
    totalGlobal: 28185
  });
}
