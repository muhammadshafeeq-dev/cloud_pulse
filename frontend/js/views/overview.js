/**
 * CloudPulse Overview View (Section A)
 * High-level cluster KPIs, health statuses, and active run badge
 */

import { state } from '../state.js';
import { api } from '../api.js';
import { formatNumber, formatDuration, setText, showToast } from '../utils.js';

export class OverviewView {
  constructor() {
    this.container = document.getElementById('view-overview');
    this.unsubscribe = null;
  }

  mount() {
    this._render();
    this._setupListeners();
    this._subscribeState();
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
      <div id="overview-test-banner" class="callout callout-info hidden" style="border-left-width: 6px;">
        <div style="width: 100%;">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--space-2);">
            <div style="display: flex; align-items: center; gap: var(--space-2);">
              <span class="status-indicator-dot online"></span>
              <strong class="callout-title">Locust Load Test in Progress</strong>
              <span id="banner-scenario" class="badge badge-instance-a">read_heavy</span>
            </div>
            <a href="#loadtest" class="btn btn-primary btn-sm">View Test Console →</a>
          </div>
          <div style="display: flex; gap: var(--space-6); font-size: var(--font-xs); color: var(--text-secondary);">
            <span>Target Users: <strong id="banner-users" class="mono text-cyan">0</strong></span>
            <span>Spawn Rate: <strong id="banner-spawn" class="mono text-cyan">0/s</strong></span>
            <span>Current RPS: <strong id="banner-rps" class="mono text-cyan">0</strong></span>
            <span>Server Latency: <strong id="banner-latency" class="mono text-cyan">0 ms</strong></span>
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
          <div id="stat-total-requests" class="card-value">0</div>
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
            <span id="stat-rps">0.0</span>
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
            <span class="mono text-cyan">p95: <span id="stat-p95">0 ms</span></span>
          </div>
          <div id="stat-avg-latency" class="card-value">0 ms</div>
          <div class="card-subtext">
            <span>Min: <strong id="stat-min-latency" class="mono">0</strong> | Max: <strong id="stat-max-latency" class="mono">0</strong></span>
          </div>
        </div>

        <!-- Request Success Rate -->
        <div class="card">
          <div class="card-header">
            <span class="card-label">Success Rate</span>
            <span id="badge-success-rate" class="badge badge-status-2xx">100%</span>
          </div>
          <div class="card-value">
            <span id="stat-success-count" class="text-success">0</span>
            <span style="font-size: var(--font-lg); color: var(--text-muted); font-weight: normal;">/</span>
            <span id="stat-fail-count" class="text-danger" style="font-size: var(--font-lg);">0 err</span>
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
            <span id="stat-active-instances-badge" class="badge badge-instance-a">2 / 2 Active</span>
          </div>
          <div style="display: flex; flex-direction: column; gap: var(--space-3); margin-top: var(--space-2);">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <span style="display: flex; align-items: center; gap: 8px;">
                <span class="status-indicator-dot online"></span>
                <strong>backend-a (:8001)</strong>
              </span>
              <span id="instance-a-quick-status" class="mono text-cyan">Healthy</span>
            </div>
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <span style="display: flex; align-items: center; gap: 8px;">
                <span class="status-indicator-dot online"></span>
                <strong>backend-b (:8002)</strong>
              </span>
              <span id="instance-b-quick-status" class="mono text-cyan">Healthy</span>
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
            <span id="db-health-badge" class="badge badge-status-2xx">Healthy</span>
          </div>
          <div style="display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2);">
            <div style="display: flex; justify-content: space-between; font-size: var(--font-sm);">
              <span class="text-secondary">Connection Latency:</span>
              <span id="db-quick-latency" class="mono text-cyan">1.2 ms</span>
            </div>
            <div style="display: flex; justify-content: space-between; font-size: var(--font-sm);">
              <span class="text-secondary">Active Connections:</span>
              <span id="db-quick-conns" class="mono">2 / 20 pool</span>
            </div>
            <div style="display: flex; justify-content: space-between; font-size: var(--font-sm);">
              <span class="text-secondary">Slow Queries (>200ms):</span>
              <span id="db-quick-slow" class="mono text-success">0</span>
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
            <span id="redis-health-badge" class="badge badge-status-2xx">Healthy</span>
          </div>
          <div style="display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2);">
            <div style="display: flex; justify-content: space-between; font-size: var(--font-sm);">
              <span class="text-secondary">Cache Hit Ratio:</span>
              <span id="redis-quick-ratio" class="mono text-cyan">0.0%</span>
            </div>
            <div style="display: flex; justify-content: space-between; font-size: var(--font-sm);">
              <span class="text-secondary">Hits vs Misses:</span>
              <span class="mono"><span id="redis-quick-hits" class="text-success">0</span> / <span id="redis-quick-misses" class="text-warning">0</span></span>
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
          showToast(`Cached Query: ${dur}ms (Backend: ${res.instanceId || 'unknown'}, Cache: ${res.cacheStatus || 'HIT'})`, 'success');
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
          showToast(`Uncached Query: ${dur}ms (Backend: ${res.instanceId || 'unknown'}, Cache: ${res.cacheStatus || 'MISS'})`, 'warning');
        } catch (err) {
          showToast(`Uncached query failed: ${err.message}`, 'danger');
        } finally {
          btnUncached.disabled = false;
        }
      });
    }
  }

  _subscribeState() {
    this.unsubscribe = state.subscribe('*', (s) => {
      this._updateUI(s);
    });
  }

  _updateUI(s) {
    const cl = s.cluster;
    setText('#stat-total-requests', formatNumber(cl.totalRequests));
    setText('#stat-rps', (cl.rps || 0).toFixed(1));
    setText('#stat-avg-latency', formatDuration(cl.avgLatencyMs));
    setText('#stat-min-latency', formatDuration(cl.minLatencyMs));
    setText('#stat-max-latency', formatDuration(cl.maxLatencyMs));
    setText('#stat-p95', formatDuration(cl.p95LatencyMs));
    setText('#stat-success-count', formatNumber(cl.successRequests));
    setText('#stat-fail-count', `${formatNumber(cl.failedRequests)} err`);

    // Success rate badge calculation
    const total = (cl.successRequests || 0) + (cl.failedRequests || 0);
    const rate = total > 0 ? ((cl.successRequests / total) * 100).toFixed(1) : 100;
    setText('#badge-success-rate', `${rate}%`);

    // Database stats
    setText('#db-quick-latency', formatDuration(cl.dbLatencyMs || 1.2));
    setText('#db-quick-slow', formatNumber(s.database.appMetrics.slowQueriesCount));

    // Redis stats
    const cacheMetrics = s.cache.appMetrics;
    setText('#redis-quick-ratio', `${(cacheMetrics.hitRatioPct || 0).toFixed(1)}%`);
    setText('#redis-quick-hits', formatNumber(cacheMetrics.hits));
    setText('#redis-quick-misses', formatNumber(cacheMetrics.misses));

    // Load test banner
    const banner = document.getElementById('overview-test-banner');
    if (banner) {
      if (s.loadtest.currentRun && s.loadtest.currentRun.status === 'running') {
        banner.classList.remove('hidden');
        setText('#banner-scenario', s.loadtest.currentRun.scenario);
        setText('#banner-users', s.loadtest.currentRun.current_users || 0);
        setText('#banner-spawn', `${s.loadtest.currentRun.spawn_rate}/s`);
        setText('#banner-rps', (s.loadtest.currentRun.current_rps || 0).toFixed(1));
        setText('#banner-latency', formatDuration(s.loadtest.currentRun.server_avg_latency_ms || 0));
      } else {
        banner.classList.add('hidden');
      }
    }
  }

  async _refreshData() {
    try {
      const { data } = await api.getMetrics('5m');
      if (data && data.cluster) state.update('cluster', data.cluster);
    } catch (_) {}
  }
}
