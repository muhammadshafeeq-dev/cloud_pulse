/**
 * CloudPulse Overview View (Section A)
 * High-level cluster KPIs, health statuses, and active run badge
 */

import { state } from '../state.js';
import { api } from '../api.js';
import { formatNumber, formatDuration, setText, showToast, fmt, applyStatusBadge, getBackendCounts, showError, clearError } from '../utils.js';

export class OverviewView {
  constructor() {
    this.container = document.getElementById('view-overview');
    this.unsubscribe = null;
  }

  mount() {
    this._render();
    this._setupListeners();
    this._subscribeState();
    this.paint();
    this._refreshData();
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
            <span class="brand-icon">⚡</span>
            Cluster Overview
          </h1>
          <p class="section-subtitle">Real-time telemetry aggregated from backend instances via Redis Pub/Sub</p>
        </div>
        <div style="display: flex; gap: var(--space-3);">
          <button id="btn-quick-cached" class="btn btn-secondary btn-sm">
            <span>⚡ Test Cached Query</span>
          </button>
          <button id="btn-quick-uncached" class="btn btn-secondary btn-sm">
            <span>🐢 Test Uncached Query</span>
          </button>
        </div>
      </div>

      <!-- Active Load Test Banner (Shown only when test is running) -->
      <div id="overview-error-slot"></div>
      <div id="overview-test-banner" class="callout callout-info hidden" style="border-left-width: 6px;">
        <div style="width: 100%;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--space-2);">
            <div style="display: flex; align-items: center; gap: var(--space-2);">
              <span class="status-indicator-dot online"></span>
              <strong class="callout-title">Locust Load Test in Progress</strong>
              <span id="banner-scenario" class="badge badge-instance-a">-</span>
            </div>
            <a href="#loadtest" class="btn btn-primary btn-sm">View Test Console →</a>
          </div>
          <div style="display: flex; gap: var(--space-6); font-size: var(--font-xs); color: var(--text-secondary);">
            <span>Target Users: <strong id="banner-users" class="mono text-cyan">-</strong></span>
            <span>Spawn Rate: <strong id="banner-spawn" class="mono text-cyan">-</strong></span>
            <span>Current RPS: <strong id="banner-rps" class="mono text-cyan">-</strong></span>
            <span>Server Latency: <strong id="banner-latency" class="mono text-cyan">-</strong></span>
          </div>
        </div>
      </div>

      <!-- Primary KPI Grid -->
      <div class="grid-cols-4">
        <!-- Total Requests -->
        <div class="card">
          <div class="card-header">
            <span class="card-label">Total Workload Requests</span>
            <span class="badge badge-instance-unknown">Cluster</span>
          </div>
          <div id="stat-total-requests" class="card-value">-</div>
          <div class="card-subtext">
            <span>Excludes internal <code class="mono">infra</code> polling</span>
          </div>
        </div>

        <!-- Requests Per Second (RPS) -->
        <div class="card">
          <div class="card-header">
            <span class="card-label">Current Throughput</span>
            <span class="status-indicator-dot online"></span>
          </div>
          <div class="card-value">
            <span id="stat-rps">-</span>
            <span style="font-size: var(--font-base); font-weight: normal; color: var(--text-muted);">RPS</span>
          </div>
          <div class="card-subtext">
            <span class="text-cyan">1-second sliding bucket</span>
          </div>
        </div>

        <!-- Average Response Time -->
        <div class="card">
          <div class="card-header">
            <span class="card-label">Avg Response Time</span>
            <span class="mono text-cyan">p95: <span id="stat-p95">-</span></span>
          </div>
          <div id="stat-avg-latency" class="card-value">-</div>
          <div class="card-subtext">
            <span>Min: <strong id="stat-min-latency" class="mono">-</strong> | Max: <strong id="stat-max-latency" class="mono">-</strong></span>
          </div>
        </div>

        <!-- Request Success Rate -->
        <div class="card">
          <div class="card-header">
            <span class="card-label">Success Rate</span>
            <span id="badge-success-rate" class="badge badge-instance-unknown">-</span>
          </div>
          <div class="card-value">
            <span id="stat-success-count" class="text-success">-</span>
            <span style="font-size: var(--font-lg); color: var(--text-muted); font-weight: normal;">/</span>
            <span id="stat-fail-count" class="text-danger" style="font-size: var(--font-lg);">-</span>
          </div>
          <div class="card-subtext">
            <span>2xx OK vs 4xx/5xx Errors</span>
          </div>
        </div>
      </div>

      <!-- Subsystems Health & Quick Inspection Grid -->
      <div class="grid-cols-3">
        <!-- Backend Instances Health -->
        <div class="card">
          <div class="card-header">
            <span class="card-label">Application Tier</span>
            <span id="stat-active-instances-badge" class="badge badge-instance-unknown">-</span>
          </div>
          <div style="display: flex; flex-direction: column; gap: var(--space-3); margin-top: var(--space-2);">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <span style="display: flex; align-items: center; gap: 8px;">
                <span id="instance-a-quick-dot" class="status-indicator-dot offline"></span>
                <strong>backend-a (:8001)</strong>
              </span>
              <span id="instance-a-quick-status" class="mono text-muted">-</span>
            </div>
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <span style="display: flex; align-items: center; gap: 8px;">
                <span id="instance-b-quick-dot" class="status-indicator-dot offline"></span>
                <strong>backend-b (:8002)</strong>
              </span>
              <span id="instance-b-quick-status" class="mono text-muted">-</span>
            </div>
          </div>
          <div class="card-subtext" style="margin-top: var(--space-4);">
            <a href="#instances">Inspect Instance Balances & Failure Demo →</a>
          </div>
        </div>

        <!-- PostgreSQL Health -->
        <div class="card">
          <div class="card-header">
            <span class="card-label">Data Tier: PostgreSQL</span>
            <span id="db-health-badge" class="badge badge-instance-unknown">Unknown</span>
          </div>
          <div style="display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2);">
            <div style="display: flex; justify-content: space-between; font-size: var(--font-sm);">
              <span class="text-secondary">Connection Latency:</span>
              <span id="db-quick-latency" class="mono text-cyan">-</span>
            </div>
            <div style="display: flex; justify-content: space-between; font-size: var(--font-sm);">
              <span class="text-secondary">Active Connections:</span>
              <span id="db-quick-conns" class="mono">-</span>
            </div>
            <div style="display: flex; justify-content: space-between; font-size: var(--font-sm);">
              <span class="text-secondary">Slow Queries (>200ms):</span>
              <span id="db-quick-slow" class="mono">-</span>
            </div>
          </div>
          <div class="card-subtext" style="margin-top: var(--space-4);">
            <a href="#database">View SQL Instrumentation & Native Stats →</a>
          </div>
        </div>

        <!-- Redis Cache Health -->
        <div class="card">
          <div class="card-header">
            <span class="card-label">Data Tier: Redis</span>
            <span id="redis-health-badge" class="badge badge-instance-unknown">Unknown</span>
          </div>
          <div style="display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2);">
            <div style="display: flex; justify-content: space-between; font-size: var(--font-sm);">
              <span class="text-secondary">Cache Hit Ratio:</span>
              <span id="redis-quick-ratio" class="mono text-cyan">-</span>
            </div>
            <div style="display: flex; justify-content: space-between; font-size: var(--font-sm);">
              <span class="text-secondary">Hits vs Misses:</span>
              <span class="mono"><span id="redis-quick-hits" class="text-success">-</span> / <span id="redis-quick-misses" class="text-warning">-</span></span>
            </div>
            <div style="display: flex; justify-content: space-between; font-size: var(--font-sm);">
              <span class="text-secondary">Key Partitioning:</span>
              <span class="mono text-muted">cache:* & cp:*</span>
            </div>
          </div>
          <div class="card-subtext" style="margin-top: var(--space-4);">
            <a href="#cache">View Cache Telemetry & Flush Tool →</a>
          </div>
        </div>
      </div>
    `;
  }

  _setupListeners() {
    const btnCached = document.getElementById('btn-quick-cached');
    const btnUncached = document.getElementById('btn-quick-uncached');

    if (btnCached) {
      btnCached.addEventListener('click', async () => {
        try {
          btnCached.disabled = true;
          const start = performance.now();
          const res = await api.getDataCached();
          const dur = (performance.now() - start).toFixed(1);
          showToast(`Cached Query: ${dur}ms (Backend: ${fmt(res.instanceId)}, Cache: ${fmt(res.cacheStatus)})`, 'success');
        } catch (err) {
          showToast(`Cached query failed: ${err.message}`, 'danger');
        } finally {
          btnCached.disabled = false;
        }
      });
    }

    if (btnUncached) {
      btnUncached.addEventListener('click', async () => {
        try {
          btnUncached.disabled = true;
          const start = performance.now();
          const res = await api.getDataUncached();
          const dur = (performance.now() - start).toFixed(1);
          showToast(`Uncached Query: ${dur}ms (Backend: ${fmt(res.instanceId)}, Cache: ${fmt(res.cacheStatus)})`, 'warning');
        } catch (err) {
          showToast(`Uncached query failed: ${err.message}`, 'danger');
        } finally {
          btnUncached.disabled = false;
        }
      });
    }
  }

  _subscribeState() {
    this.unsubscribe = state.subscribe('*', () => {
      this.paint();
    });
  }

  paint() {
    this._updateUI(state.state);
  }

  _updateUI(s) {
    const cl = s.cluster;
    setText('#stat-total-requests', formatNumber(cl.totalRequests));
    setText('#stat-rps', fmt(cl.rps, { digits: 1 }));
    setText('#stat-avg-latency', formatDuration(cl.avgLatencyMs));
    setText('#stat-min-latency', formatDuration(cl.minLatencyMs));
    setText('#stat-max-latency', formatDuration(cl.maxLatencyMs));
    setText('#stat-p95', formatDuration(cl.p95LatencyMs));
    setText('#stat-success-count', formatNumber(cl.successRequests));
    setText('#stat-fail-count', cl.failedRequests == null ? '-' : `${formatNumber(cl.failedRequests)} err`);

    // Success rate: only when both counters are known and at least one request happened.
    const rateBadge = document.getElementById('badge-success-rate');
    if (rateBadge) {
      const known = cl.successRequests != null && cl.failedRequests != null;
      const total = known ? cl.successRequests + cl.failedRequests : 0;
      if (known && total > 0) {
        rateBadge.textContent = `${((cl.successRequests / total) * 100).toFixed(1)}%`;
        rateBadge.className = 'badge badge-status-2xx';
      } else {
        rateBadge.textContent = '-';
        rateBadge.className = 'badge badge-instance-unknown';
      }
    }

    // Application tier: counts and per-instance status come from real heartbeats only.
    const counts = getBackendCounts(s);
    const activeBadge = document.getElementById('stat-active-instances-badge');
    if (activeBadge) {
      activeBadge.textContent = counts ? `${counts.active} / ${counts.total} Active` : '-';
      activeBadge.className = counts ? 'badge badge-instance-a' : 'badge badge-instance-unknown';
    }
    const instStatus = (id) => (s.instances && s.instances[id] ? s.instances[id].status : null);
    setText('#instance-a-quick-status', fmt(instStatus('backend-a')));
    setText('#instance-b-quick-status', fmt(instStatus('backend-b')));
    ['a', 'b'].forEach((k) => {
      const dot = document.getElementById(`instance-${k}-quick-dot`);
      if (dot) dot.className = 'status-indicator-dot ' + (instStatus(`backend-${k}`) === 'healthy' ? 'online' : 'offline');
    });

    // Database stats
    applyStatusBadge('#db-health-badge', cl.dbStatus);
    setText('#db-quick-latency', formatDuration(cl.dbLatencyMs));
    setText('#db-quick-conns', fmt(s.database.pgNative.activeConnections));
    setText('#db-quick-slow', formatNumber(s.database.appMetrics.slowQueriesCount));

    // Redis stats
    const cacheMetrics = s.cache.appMetrics;
    applyStatusBadge('#redis-health-badge', cl.redisStatus);
    setText('#redis-quick-ratio', fmt(cacheMetrics.hitRatioPct, { digits: 1, suffix: '%' }));
    setText('#redis-quick-hits', formatNumber(cacheMetrics.hits));
    setText('#redis-quick-misses', formatNumber(cacheMetrics.misses));

    // Load test banner
    const banner = document.getElementById('overview-test-banner');
    if (banner) {
      const run = s.loadtest.currentRun;
      if (run && run.status === 'running') {
        banner.classList.remove('hidden');
        setText('#banner-scenario', fmt(run.scenario));
        setText('#banner-users', fmt(run.current_users));
        setText('#banner-spawn', run.spawn_rate == null ? '-' : `${run.spawn_rate}/s`);
        setText('#banner-rps', fmt(run.current_rps, { digits: 1 }));
        setText('#banner-latency', formatDuration(run.server_avg_ms));
      } else {
        banner.classList.add('hidden');
      }
    }
  }

  async _refreshData() {
    const errSlot = document.getElementById('overview-error-slot');
    clearError(errSlot);
    try {
      const { data } = await api.getMetrics('5m');
      if (data && data.cluster) state.update('cluster', data.cluster);
    } catch (err) {
      showError(errSlot, err.message || 'Failed to load cluster overview.', () => this._refreshData());
    }
  }
}
