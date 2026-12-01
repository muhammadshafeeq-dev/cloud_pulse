/**
 * CloudPulse Redis Cache View (Section F)
 * Application Cache Counters vs Redis Native INFO, Benchmark Triggers & Safe Flush
 */

import { state } from '../state.js';
import { api } from '../api.js';
import { charts } from '../charts.js';
import { formatNumber, formatDuration, setText, showToast, fmt, showError, clearError } from '../utils.js';

export class CacheView {
  constructor() {
    this.container = document.getElementById('view-cache');
    this.unsubscribe = null;
    this.benchChart = null;
  }

  mount() {
    this._render();
    this._setupListeners();
    this._initChart();
    this._subscribeState();
    this.paint();
    this._refreshCache();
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
            Redis In-Memory Cache
          </h1>
          <p class="section-subtitle">Accelerating aggregate queries over 50,000+ rows with volatile-lru TTL partitioning</p>
        </div>
        <div style="display: flex; gap: var(--space-3);">
          <button id="btn-clear-cache" class="btn btn-danger btn-sm">
            <span>🗑 Clear Cache (cache:* only)</span>
          </button>
        </div>
      </div>

      <!-- Namespace Partitioning Architecture Callout (Section 4.4 Requirement) -->
      <div id="cache-error-slot"></div>
      <div class="callout callout-info">
        <div>
          <strong class="callout-title">Architectural Rule: Strict Cache vs Metric Namespace Separation</strong>
          <p style="font-size: var(--font-xs); margin-top: 4px;">
            Application caching strictly uses prefix <code class="mono">cache:*</code>. Shared metrics and locks strictly use prefix <code class="mono">cp:*</code>. "Clear cache" safely invokes <code class="mono">SCAN cache:*</code> and never uses <code class="mono">FLUSHALL</code>, ensuring metric history and distributed locks remain intact.
          </p>
        </div>
      </div>

      <!-- Dual Monitoring Blocks (Application Counters vs Redis Native INFO) -->
      <div class="grid-cols-2">
        <!-- Block 1: Application Cache Counters -->
        <div class="card" style="border-top: 4px solid var(--status-success);">
          <div class="card-header">
            <div>
              <span class="card-label">Block 1: Application-Level Counters</span>
              <h3 style="font-size: var(--font-base); margin-top: 2px;">Instrumented Cache Hits & Misses</h3>
            </div>
            <span class="badge badge-status-2xx">App Workload</span>
          </div>

          <div class="grid-cols-2" style="margin-bottom: var(--space-3);">
            <div class="card" style="padding: var(--space-2); background: var(--bg-surface-elevated);">
              <span class="card-label">Cache Hit Ratio</span>
              <div id="cache-app-ratio" class="card-value" style="font-size: var(--font-xl);">-</div>
              <div class="card-subtext">Hits / (Hits + Misses)</div>
            </div>
            <div class="card" style="padding: var(--space-2); background: var(--bg-surface-elevated);">
              <span class="card-label">Avg Cache Latency</span>
              <div id="cache-app-latency" class="card-value" style="font-size: var(--font-xl);">-</div>
              <div class="card-subtext">Direct RAM retrieval</div>
            </div>
          </div>

          <div style="display: flex; justify-content: space-between; font-size: var(--font-sm); padding: var(--space-3) 0; border-top: 1px solid var(--border-subtle);">
            <span>Hits: <strong id="cache-app-hits" class="mono text-success">-</strong></span>
            <span>Misses: <strong id="cache-app-misses" class="mono text-danger">-</strong></span>
            <span>Bypasses: <strong id="cache-app-bypasses" class="mono text-muted">-</strong></span>
            <span>Hot Keys: <strong id="cache-app-keys" class="mono text-cyan">-</strong></span>
          </div>
        </div>

        <!-- Block 2: Redis Native INFO -->
        <div class="card" style="border-top: 4px solid var(--accent-cyan);">
          <div class="card-header">
            <div>
              <span class="card-label">Block 2: Redis Server-Native INFO</span>
              <h3 style="font-size: var(--font-base); margin-top: 2px;">Redis INFO stats & INFO memory</h3>
            </div>
            <span class="badge badge-instance-unknown">Redis Engine</span>
          </div>

          <div class="grid-cols-2" style="margin-bottom: var(--space-3);">
            <div class="card" style="padding: var(--space-2); background: var(--bg-surface-elevated);">
              <span class="card-label">Used Memory</span>
              <div id="redis-native-mem" class="card-value" style="font-size: var(--font-xl);">-</div>
              <div class="card-subtext">Peak: <span id="redis-native-peak" class="mono">-</span></div>
            </div>
            <div class="card" style="padding: var(--space-2); background: var(--bg-surface-elevated);">
              <span class="card-label">Connected Clients</span>
              <div id="redis-native-clients" class="card-value" style="font-size: var(--font-xl);">-</div>
              <div class="card-subtext">Backend connection pool</div>
            </div>
          </div>

          <div style="display: flex; flex-direction: column; gap: var(--space-2); font-size: var(--font-xs); padding: var(--space-2) 0; border-top: 1px solid var(--border-subtle);">
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Engine Version:</span>
              <strong id="redis-native-ver" class="mono">-</strong>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Server Keyspace Hits:</span>
              <strong id="redis-native-keyspace-hits" class="mono text-success">-</strong>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Server Keyspace Misses:</span>
              <strong id="redis-native-keyspace-misses" class="mono text-danger">-</strong>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Evicted Keys (volatile-lru policy):</span>
              <strong id="redis-native-evicted" class="mono text-warning">-</strong>
            </div>
          </div>
        </div>
      </div>

      <!-- Live Interactive Query Benchmark Card -->
      <div class="card" style="margin-top: var(--space-6);">
        <div class="card-header">
          <div>
            <span class="card-label">Live Benchmark: Cached vs Uncached Aggregate Query</span>
            <p id="bench-speedup-note" style="font-size: var(--font-xs); color: var(--text-secondary); margin-top: 2px;">
              Executes the exact same aggregate query across test_records. Run both queries to compare measured latency.
            </p>
          </div>
          <div style="display: flex; gap: var(--space-3);">
            <button id="btn-bench-cached" class="btn btn-primary">
              <span>⚡ Execute Cached Query</span>
            </button>
            <button id="btn-bench-uncached" class="btn btn-secondary">
              <span>🐢 Execute Uncached Query</span>
            </button>
          </div>
        </div>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-6); align-items: center;">
          <!-- Benchmark Chart -->
          <div class="chart-container" style="height: 220px;">
            <canvas id="chart-benchmark-bar"></canvas>
          </div>

          <!-- Benchmark Feedback Details -->
          <div style="display: flex; flex-direction: column; gap: var(--space-4);">
            <div class="card" style="padding: var(--space-4); background: var(--bg-surface-elevated);">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--space-2);">
                <strong style="font-size: var(--font-sm);">Last Cached Query</strong>
                <span id="bench-cached-badge" class="badge badge-instance-unknown">-</span>
              </div>
              <p style="font-size: var(--font-xs); color: var(--text-muted); margin: 0;">
                Server: <strong id="bench-cached-server-ms" class="mono text-success">-</strong> | Browser RTT: <strong id="bench-cached-ms" class="mono text-cyan">-</strong>
              </p>
            </div>

            <div class="card" style="padding: var(--space-4); background: var(--bg-surface-elevated);">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--space-2);">
                <strong style="font-size: var(--font-sm);">Last Uncached Query</strong>
                <span id="bench-uncached-badge" class="badge badge-instance-unknown">-</span>
              </div>
              <p style="font-size: var(--font-xs); color: var(--text-muted); margin: 0;">
                Server: <strong id="bench-uncached-server-ms" class="mono text-warning">-</strong> | Browser RTT: <strong id="bench-uncached-ms" class="mono text-cyan">-</strong>
              </p>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  _setupListeners() {
    const btnClear = document.getElementById('btn-clear-cache');
    const btnCached = document.getElementById('btn-bench-cached');
    const btnUncached = document.getElementById('btn-bench-uncached');

    if (btnClear) {
      btnClear.addEventListener('click', async () => {
        if (confirm('Clear all cached query keys (cache:*)? Metrics (cp:*) will be preserved.')) {
          try {
            await api.clearCache();
            showToast('Cache cleared successfully! Only keys matching cache:* were purged.', 'success');
            this._refreshCache();
          } catch (err) {
            showToast(`Clear cache failed: ${err.message}`, 'danger');
          }
        }
      });
    }

    if (btnCached) {
      btnCached.addEventListener('click', async () => {
        try {
          btnCached.disabled = true;
          const start = performance.now();
          const res = await api.getDataCached();
          const rtt = Number((performance.now() - start).toFixed(1));
          const serverMs = res.data?.execution_ms ?? null;
          const outcome = String(res.data?.cache || res.cacheStatus || '-').toUpperCase();
          const badgeCls = outcome === 'HIT' ? 'badge-cache-hit' : outcome === 'MISS' ? 'badge-cache-miss' : 'badge-cache-bypass';

          setText('#bench-cached-server-ms', formatDuration(serverMs));
          setText('#bench-cached-ms', `${rtt} ms`);
          setText('#bench-cached-badge', `${outcome} (${formatDuration(serverMs)})`);
          document.getElementById('bench-cached-badge')?.setAttribute('class', `badge ${badgeCls}`);
          showToast(`Cached endpoint: ${outcome} | Server ${formatDuration(serverMs)} | RTT ${rtt}ms (${fmt(res.instanceId)})`, outcome === 'HIT' ? 'success' : 'info');

          this._lastCachedServerMs = serverMs;
          this._updateSpeedupNote();
          if (this.benchChart) {
            this.benchChart.data.datasets[0].data[0] = serverMs ?? rtt;
            this.benchChart.update('none');
          }
        } catch (err) {
          showToast(`Cached test failed: ${err.message}`, 'danger');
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
          const rtt = Number((performance.now() - start).toFixed(1));
          const serverMs = res.data?.execution_ms ?? null;
          const outcome = String(res.data?.cache || res.cacheStatus || 'BYPASS').toUpperCase();

          setText('#bench-uncached-server-ms', formatDuration(serverMs));
          setText('#bench-uncached-ms', `${rtt} ms`);
          setText('#bench-uncached-badge', `${outcome} (${formatDuration(serverMs)})`);
          document.getElementById('bench-uncached-badge')?.setAttribute('class', 'badge badge-cache-bypass');
          showToast(`Uncached endpoint: ${outcome} | Server ${formatDuration(serverMs)} | RTT ${rtt}ms (${fmt(res.instanceId)})`, 'warning');

          this._lastUncachedServerMs = serverMs;
          this._updateSpeedupNote();
          if (this.benchChart) {
            this.benchChart.data.datasets[0].data[1] = serverMs ?? rtt;
            this.benchChart.update('none');
          }
        } catch (err) {
          showToast(`Uncached test failed: ${err.message}`, 'danger');
        } finally {
          btnUncached.disabled = false;
        }
      });
    }
  }

  _initChart() {
    this.benchChart = charts.createBenchmarkBarChart('chart-benchmark-bar');
  }

  _subscribeState() {
    this.unsubscribe = state.subscribe('cache', () => {
      this.paint();
    });
  }

  paint() {
    this._updateUI(state.get('cache'));
  }

  _updateUI(c) {
    if (!c) return;

    const app = c.appMetrics || {};
    setText('#cache-app-ratio', fmt(app.hitRatioPct, { digits: 1, suffix: '%' }));
    setText('#cache-app-latency', formatDuration(app.avgResponseTimeMs));
    setText('#cache-app-hits', formatNumber(app.hits));
    setText('#cache-app-misses', formatNumber(app.misses));
    setText('#cache-app-bypasses', formatNumber(app.bypasses));
    setText('#cache-app-keys', app.cachedKeysCount == null ? '-' : `${formatNumber(app.cachedKeysCount)} active`);

    const nat = c.redisNative || {};
    setText('#redis-native-mem', fmt(nat.usedMemoryHuman));
    setText('#redis-native-peak', fmt(nat.peakMemoryHuman));
    setText('#redis-native-clients', fmt(nat.connectedClients));
    setText('#redis-native-ver', nat.version == null ? '-' : `Redis ${nat.version}`);
    setText('#redis-native-keyspace-hits', formatNumber(nat.totalKeyspaceHits));
    setText('#redis-native-keyspace-misses', formatNumber(nat.totalKeyspaceMisses));
    setText('#redis-native-evicted', formatNumber(nat.evictedKeys));
  }

  _updateSpeedupNote() {
    if (this._lastCachedServerMs > 0 && this._lastUncachedServerMs > 0) {
      const ratio = (this._lastUncachedServerMs / this._lastCachedServerMs).toFixed(1);
      setText('#bench-speedup-note', `Measured server speedup: ${ratio}x faster (${formatDuration(this._lastCachedServerMs)} vs ${formatDuration(this._lastUncachedServerMs)}).`);
    }
  }

  async _refreshCache() {
    const errSlot = document.getElementById('cache-error-slot');
    clearError(errSlot);
    try {
      const { data } = await api.getMetrics('5m');
      if (data && data.cache) {
        state.update('cache', data.cache);
      }
    } catch (err) {
      showError(errSlot, err.message || 'Failed to load cache metrics.', () => this._refreshCache());
    }
  }
}
