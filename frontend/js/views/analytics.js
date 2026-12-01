/**
 * CloudPulse Analytics View (Section G)
 * 8 Interactive Chart.js Graphs seeded from server time-series endpoints
 * with 5m/15m/1h range selector, per-interval counts, and empty states.
 */

import { state } from '../state.js';
import { api } from '../api.js';
import { charts } from '../charts.js';
import { formatTime, getInstanceMeta } from '../utils.js';

export class AnalyticsView {
  constructor() {
    this.container = document.getElementById('view-analytics');
    this.unsubscribe = null;
    this.activeRange = '15m';
    this.lastClusterTs = null;
    this.prevHits = null;
    this.prevMisses = null;
  }

  mount() {
    this._render();
    this._setupListeners();
    this._initCharts();
    this._subscribeState();
    this.paint();
    this._fetchData();
  }

  unmount() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  _render() {
    if (!this.container) return;

    this.container.innerHTML = `
      <div class="section-header">
        <div class="section-title-wrap">
          <h1 class="section-title">
            <span class="brand-icon">📈</span>
            Performance Analytics & Observability
          </h1>
          <p class="section-subtitle">Server time-series telemetry rendered with local Chart.js 4.4.x</p>
        </div>
        <!-- Time Range Selector -->
        <div style="display: flex; align-items: center; gap: var(--space-2); background: var(--bg-surface-elevated); padding: var(--space-1); border-radius: var(--radius-md); border: 1px solid var(--border-subtle);">
          <button class="btn btn-sm btn-range ${this.activeRange === '5m' ? 'btn-primary' : 'btn-outline'}" data-range="5m">5 Minutes</button>
          <button class="btn btn-sm btn-range ${this.activeRange === '15m' ? 'btn-primary' : 'btn-outline'}" data-range="15m">15 Minutes</button>
          <button class="btn btn-sm btn-range ${this.activeRange === '1h' ? 'btn-primary' : 'btn-outline'}" data-range="1h">1 Hour</button>
        </div>
      </div>

      <!-- Charts Grid 1: Requests & Response Time -->
      <div class="grid-cols-2">
        <div class="card">
          <div class="card-header">
            <span class="card-label">1. Requests Over Time</span>
            <span class="badge badge-instance-unknown">Per-Interval Count</span>
          </div>
          <div class="chart-container">
            <canvas id="chart-reqs-time" aria-label="Requests over time chart"></canvas>
            <div id="empty-chart-reqs-time" class="empty-state" style="position:absolute;inset:0;padding:var(--space-4);">
              <div class="empty-state-desc">No request telemetry recorded for this range yet.</div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <span class="card-label">2. Response Time Over Time (avg / p95)</span>
            <span class="badge badge-instance-unknown">Approximate, from histogram buckets</span>
          </div>
          <div class="chart-container">
            <canvas id="chart-latency-time" aria-label="Response time over time chart"></canvas>
            <div id="empty-chart-latency-time" class="empty-state" style="position:absolute;inset:0;padding:var(--space-4);">
              <div class="empty-state-desc">No latency telemetry recorded for this range yet.</div>
            </div>
          </div>
        </div>
      </div>

      <!-- Charts Grid 2: Success/Fail & Requests Per Instance -->
      <div class="grid-cols-2">
        <div class="card">
          <div class="card-header">
            <span class="card-label">3. Successful vs Failed Requests</span>
            <span class="badge badge-status-2xx">Per-Interval Counts</span>
          </div>
          <div class="chart-container">
            <canvas id="chart-success-fail" aria-label="Successful versus failed requests chart"></canvas>
            <div id="empty-chart-success-fail" class="empty-state" style="position:absolute;inset:0;padding:var(--space-4);">
              <div class="empty-state-desc">No status breakdown recorded for this range yet.</div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <span class="card-label">4. Requests per Backend Instance</span>
            <span class="badge badge-instance-a">Load Distribution</span>
          </div>
          <div class="chart-container">
            <canvas id="chart-instances-bar" aria-label="Requests per backend instance chart"></canvas>
            <div id="empty-chart-instances-bar" class="empty-state" style="position:absolute;inset:0;padding:var(--space-4);">
              <div class="empty-state-desc">No per-instance traffic recorded for this range yet.</div>
            </div>
          </div>
        </div>
      </div>

      <!-- Charts Grid 3: Database & Cache -->
      <div class="grid-cols-2">
        <div class="card">
          <div class="card-header">
            <span class="card-label">5. Database Query Performance</span>
            <span class="badge badge-instance-unknown">SQLAlchemy Avg ms</span>
          </div>
          <div class="chart-container">
            <canvas id="chart-db-perf" aria-label="Database query performance chart"></canvas>
            <div id="empty-chart-db-perf" class="empty-state" style="position:absolute;inset:0;padding:var(--space-4);">
              <div class="empty-state-desc">No database query telemetry recorded for this range yet.</div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <span class="card-label">6. Cache Hits vs Misses</span>
            <span class="badge badge-status-2xx">Per-Interval Counts</span>
          </div>
          <div class="chart-container">
            <canvas id="chart-cache-hits-misses" aria-label="Cache hits versus misses chart"></canvas>
            <div id="empty-chart-cache-hits-misses" class="empty-state" style="position:absolute;inset:0;padding:var(--space-4);">
              <div class="empty-state-desc">No cache activity recorded for this range yet.</div>
            </div>
          </div>
        </div>
      </div>

      <!-- Charts Grid 4: RPS & Cached vs Uncached Comparison -->
      <div class="grid-cols-2">
        <div class="card">
          <div class="card-header">
            <span class="card-label">7. Requests Per Second (RPS)</span>
            <span class="badge badge-instance-unknown">Throughput</span>
          </div>
          <div class="chart-container">
            <canvas id="chart-rps-time" aria-label="Requests per second chart"></canvas>
            <div id="empty-chart-rps-time" class="empty-state" style="position:absolute;inset:0;padding:var(--space-4);">
              <div class="empty-state-desc">No throughput telemetry recorded for this range yet.</div>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <span class="card-label">8. Cached vs Uncached Response Time</span>
            <span class="badge badge-instance-unknown">Latest Comparison Group</span>
          </div>
          <div class="chart-container">
            <canvas id="chart-compare-group" aria-label="Cached versus uncached response time comparison chart"></canvas>
            <div id="empty-chart-compare-group" class="empty-state" style="position:absolute;inset:0;padding:var(--space-4);">
              <div class="empty-state-desc">Run "Compare Cached vs Uncached" in Load Testing to populate this chart.</div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  _setupListeners() {
    const rangeButtons = this.container.querySelectorAll('.btn-range');
    rangeButtons.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        rangeButtons.forEach((b) => {
          b.className = 'btn btn-sm btn-range btn-outline';
        });
        e.target.className = 'btn btn-sm btn-range btn-primary';
        this.activeRange = e.target.dataset.range;
        this._fetchData();
      });
    });
  }

  _initCharts() {
    const colors = charts.getColors();

    // 1. Requests over time
    charts.createTimeSeriesChart('chart-reqs-time', 'Requests', colors.blue, 'req');

    // 2. Response time over time (avg / p95)
    charts.createMultiLineChart('chart-latency-time', [
      { label: 'Avg Latency (ms)', color: colors.cyan },
      { label: 'p95 Latency (ms, approx)', color: colors.amber },
    ]);

    // 3. Successful vs failed
    charts.createMultiLineChart('chart-success-fail', [
      { label: '2xx/3xx OK', color: colors.emerald },
      { label: '4xx/5xx Errors', color: colors.rose },
    ]);

    // 4. Requests per backend instance (Bar)
    const instCanvas = document.getElementById('chart-instances-bar');
    if (instCanvas && window.Chart) {
      if (charts.charts.has('chart-instances-bar')) charts.charts.get('chart-instances-bar').destroy();
      charts.charts.set(
        'chart-instances-bar',
        new window.Chart(instCanvas.getContext('2d'), {
          type: 'bar',
          data: { labels: [], datasets: [{ label: 'Requests', data: [], backgroundColor: [] }] },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              x: { grid: { display: false }, ticks: { color: colors.text } },
              y: { beginAtZero: true, grid: { color: colors.grid }, ticks: { color: colors.text } },
            },
          },
        })
      );
    }

    // 5. Database query performance
    charts.createTimeSeriesChart('chart-db-perf', 'DB Avg Query Duration', colors.amber, 'ms');

    // 6. Cache hits vs misses
    charts.createMultiLineChart('chart-cache-hits-misses', [
      { label: 'Cache Hits', color: colors.emerald },
      { label: 'Cache Misses', color: colors.rose },
    ]);

    // 7. Requests per second
    charts.createTimeSeriesChart('chart-rps-time', 'Throughput', colors.cyan, 'RPS');

    // 8. Cached vs Uncached comparison group
    charts.createMultiLineChart('chart-compare-group', [
      { label: 'Uncached (ms)', color: colors.amber },
      { label: 'Cached (ms)', color: colors.emerald },
    ]);
  }

  _toggleEmpty(canvasId, hasData) {
    const emptyEl = document.getElementById(`empty-${canvasId}`);
    if (emptyEl) emptyEl.classList.toggle('hidden', Boolean(hasData));
  }

  _subscribeState() {
    this.unsubscribe = state.subscribe('cluster', () => {
      this.paint();
    });
  }

  paint() {
    // Append incremental live WebSocket updates using server timestamps only
    const cl = state.get('cluster');
    if (!cl || !cl.lastUpdatedAt || cl.lastUpdatedAt === this.lastClusterTs) return;
    this.lastClusterTs = cl.lastUpdatedAt;
    const label = formatTime(cl.lastUpdatedAt);

    if (cl.rps != null) {
      charts.pushPoint('chart-rps-time', label, cl.rps);
      this._toggleEmpty('chart-rps-time', true);
    }
    if (cl.avgLatencyMs != null || cl.p95LatencyMs != null) {
      charts.pushPoint('chart-latency-time', label, cl.avgLatencyMs ?? null, 0);
      charts.pushPoint('chart-latency-time', label, cl.p95LatencyMs ?? null, 1);
      this._toggleEmpty('chart-latency-time', true);
    }
    if (cl.dbLatencyMs != null) {
      charts.pushPoint('chart-db-perf', label, cl.dbLatencyMs);
      this._toggleEmpty('chart-db-perf', true);
    }

    // Cache hits/misses delta per interval (never cumulative climb)
    const cache = state.get('cache')?.appMetrics;
    if (cache && cache.hits != null && cache.misses != null) {
      if (this.prevHits !== null && this.prevMisses !== null) {
        const dHits = Math.max(0, cache.hits - this.prevHits);
        const dMisses = Math.max(0, cache.misses - this.prevMisses);
        charts.pushPoint('chart-cache-hits-misses', label, dHits, 0);
        charts.pushPoint('chart-cache-hits-misses', label, dMisses, 1);
        this._toggleEmpty('chart-cache-hits-misses', true);
      }
      this.prevHits = cache.hits;
      this.prevMisses = cache.misses;
    }
  }

  async _fetchData() {
    const range = this.activeRange;
    try {
      const [reqRes, instRes, dbRes, cacheRes, ltRes] = await Promise.allSettled([
        api.getMetricsRequests(range),
        api.getMetricsInstances(range),
        api.getMetricsDatabase(range),
        api.getMetricsCache(range),
        api.getLoadTestResults(20),
      ]);

      // 1, 2, 3, 7 from /api/metrics/requests
      if (reqRes.status === 'fulfilled' && reqRes.value?.data) {
        const d = reqRes.value.data;
        const items = d.items || [];
        const bucketS = d.bucket_s || 1;
        const labels = items.map((b) => formatTime(b.ts));
        const has = items.length > 0;

        charts.setSeriesData('chart-reqs-time', labels, [items.map((b) => b.total ?? 0)]);
        this._toggleEmpty('chart-reqs-time', has);

        charts.setSeriesData('chart-latency-time', labels, [
          items.map((b) => b.avg_ms ?? null),
          items.map((b) => b.p95_ms ?? null),
        ]);
        this._toggleEmpty('chart-latency-time', has);

        charts.setSeriesData('chart-success-fail', labels, [
          items.map((b) => b.ok ?? 0),
          items.map((b) => b.error ?? 0),
        ]);
        this._toggleEmpty('chart-success-fail', has);

        charts.setSeriesData('chart-rps-time', labels, [
          items.map((b) => (b.total != null ? Number((b.total / bucketS).toFixed(2)) : 0)),
        ]);
        this._toggleEmpty('chart-rps-time', has);
      }

      // 4 from /api/metrics/instances
      if (instRes.status === 'fulfilled' && instRes.value?.data) {
        const items = instRes.value.data.items || [];
        const instChart = charts.charts.get('chart-instances-bar');
        if (instChart) {
          instChart.data.labels = items.map((i) => getInstanceMeta(i.instance_id).label);
          instChart.data.datasets[0].data = items.map((i) => i.total ?? 0);
          instChart.data.datasets[0].backgroundColor = items.map((i) => getInstanceMeta(i.instance_id).color);
          instChart.update('none');
        }
        this._toggleEmpty('chart-instances-bar', items.length > 0);
      }

      // 5 from /api/metrics/database
      if (dbRes.status === 'fulfilled' && dbRes.value?.data) {
        const items = dbRes.value.data.series || [];
        const labels = items.map((b) => formatTime(b.ts));
        charts.setSeriesData('chart-db-perf', labels, [items.map((b) => b.avg_ms ?? null)]);
        this._toggleEmpty('chart-db-perf', items.length > 0);
      }

      // 6 from /api/metrics/cache
      if (cacheRes.status === 'fulfilled' && cacheRes.value?.data) {
        const items = cacheRes.value.data.series || [];
        const labels = items.map((b) => formatTime(b.ts));
        charts.setSeriesData('chart-cache-hits-misses', labels, [
          items.map((b) => b.hits ?? 0),
          items.map((b) => b.misses ?? 0),
        ]);
        this._toggleEmpty('chart-cache-hits-misses', items.length > 0);
      }

      // 8 from /api/load-tests/results (latest comparison_group_id pair)
      if (ltRes.status === 'fulfilled' && ltRes.value?.data) {
        const runs = ltRes.value.data.items || [];
        const withGroup = runs.filter((r) => r.comparison_group_id);
        let hasCmp = false;
        if (withGroup.length > 0) {
          const gid = withGroup[0].comparison_group_id;
          const pair = withGroup.filter((r) => r.comparison_group_id === gid);
          const uncached = pair.find((r) => !r.cache_enabled);
          const cached = pair.find((r) => r.cache_enabled);
          if (uncached && cached) {
            const tsU = uncached.timeseries?.items || [];
            const tsC = cached.timeseries?.items || [];
            const maxLen = Math.max(tsU.length, tsC.length);
            if (maxLen > 0) {
              const labels = Array.from({ length: maxLen }, (_, i) => `${tsU[i]?.t_s ?? tsC[i]?.t_s ?? (i + 1) * 5}s`);
              charts.setSeriesData('chart-compare-group', labels, [
                tsU.map((p) => p.client_avg_ms ?? null),
                tsC.map((p) => p.client_avg_ms ?? null),
              ]);
              hasCmp = true;
            }
          }
        }
        this._toggleEmpty('chart-compare-group', hasCmp);
      }
    } catch (_) {}
  }
}
