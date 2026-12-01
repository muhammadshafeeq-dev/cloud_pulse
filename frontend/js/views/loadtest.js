/**
 * CloudPulse Load Testing View (Section B)
 * Server-driven execution telemetry, /api/load-tests/config form,
 * sequential Compare workflow, Reset, and side-by-side run comparison.
 */

import { state } from '../state.js';
import { api } from '../api.js';
import { charts } from '../charts.js';
import { formatNumber, formatDuration, formatDateTime, setText, showToast, el, fmt } from '../utils.js';

const ACTIVE_STATUSES = ['starting', 'running', 'stopping'];

export class LoadTestView {
  constructor() {
    this.container = document.getElementById('view-loadtest');
    this.unsubscribe = null;
    this.statusPollTimer = null;
    this.historyItems = [];
    this.compareChart = null;
  }

  mount() {
    this._render();
    this._setupListeners();
    this._subscribeState();
    this.paint();
    this._loadConfig();
    this._syncStatus();
    this._loadHistory();
  }

  unmount() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    this._stopStatusPolling();
  }

  _render() {
    if (!this.container) return;

    this.container.innerHTML = `
      <div class="section-header">
        <div class="section-title-wrap">
          <h1 class="section-title">
            <span class="brand-icon">🚀</span>
            Load Testing Console (Locust)
          </h1>
          <p class="section-subtitle">Real traffic generation via headless Locust container with server-side safety boundaries</p>
        </div>
        <div style="display: flex; gap: var(--space-2);">
          <button id="btn-compare-workflow" class="btn btn-secondary">
            <span>⚖️ Compare Cached vs Uncached</span>
          </button>
          <button id="btn-reset-metrics" class="btn btn-outline">
            <span>🧹 Reset Metrics</span>
          </button>
        </div>
      </div>

      <!-- Test Control Panel & Live Telemetry Grid -->
      <div class="grid-split">
        <!-- Configuration Form Card -->
        <div class="card">
          <div class="card-header">
            <span class="card-label">Configure Test Run</span>
            <span class="badge badge-instance-unknown">Locust REST Controller</span>
          </div>

          <form id="form-loadtest">
            <!-- Scenario -->
            <div class="form-group">
              <label class="form-label" for="lt-scenario">Workload Scenario</label>
              <select id="lt-scenario" class="form-select"></select>
            </div>

            <!-- Endpoint & Method Row -->
            <div class="form-row">
              <div class="form-group">
                <label class="form-label" for="lt-endpoint">Target Endpoint</label>
                <select id="lt-endpoint" class="form-select"></select>
              </div>
              <div class="form-group">
                <label class="form-label" for="lt-method">HTTP Method</label>
                <select id="lt-method" class="form-select"></select>
              </div>
            </div>

            <!-- Concurrency Parameters -->
            <div class="form-row">
              <div class="form-group">
                <label class="form-label" for="lt-users">Simulated Users (<span id="lt-max-users-lbl">Max -</span>)</label>
                <input id="lt-users" type="number" class="form-input" min="1" value="20" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="lt-spawn">Spawn Rate (<span id="lt-max-spawn-lbl">Max -</span>)</label>
                <input id="lt-spawn" type="number" class="form-input" min="1" value="5" required />
              </div>
            </div>

            <div class="form-row">
              <div class="form-group">
                <label class="form-label" for="lt-duration">Duration (<span id="lt-max-dur-lbl">Max -</span>)</label>
                <input id="lt-duration" type="number" class="form-input" min="1" value="60" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="lt-cache">Cache Query Mode</label>
                <select id="lt-cache" class="form-select">
                  <option value="true">Enabled (Redis Cache: 30s TTL)</option>
                  <option value="false">Disabled (Bypass Cache to DB)</option>
                </select>
              </div>
            </div>

            <!-- Action Buttons -->
            <div style="display: flex; gap: var(--space-3); margin-top: var(--space-4);">
              <button id="btn-start-test" type="submit" class="btn btn-primary" style="flex: 2;">
                <span>▶ Start Load Test</span>
              </button>
              <button id="btn-stop-test" type="button" class="btn btn-danger" style="flex: 1;" disabled>
                <span>⏹ Stop</span>
              </button>
            </div>
          </form>

          <div class="card-subtext" style="margin-top: var(--space-4);">
            <span class="text-muted">Target host is locked server-side (<code id="lt-target-host" class="mono">-</code>). Header <code class="mono">X-CloudPulse-Run-Id</code> is attached automatically.</span>
          </div>
        </div>

        <!-- Live Execution Telemetry Card -->
        <div class="card">
          <div class="card-header">
            <span class="card-label">Live Execution Status</span>
            <span id="lt-status-badge" class="badge badge-instance-unknown">Idle</span>
          </div>

          <!-- Progress Bar (driven by server elapsed_s / duration_s) -->
          <div style="margin-bottom: var(--space-4);">
            <div style="display: flex; justify-content: space-between; font-size: var(--font-xs); margin-bottom: 4px;">
              <span>Progress: <strong id="lt-elapsed" class="mono text-cyan">-</strong> / <span id="lt-total-dur">-</span></span>
              <span id="lt-progress-pct" class="mono">-</span>
            </div>
            <div style="width: 100%; height: 8px; background: var(--bg-surface-elevated); border-radius: var(--radius-full); overflow: hidden;">
              <div id="lt-progress-bar" style="width: 0%; height: 100%; background: var(--accent-gradient); transition: width 0.5s ease-out;"></div>
            </div>
          </div>

          <!-- Live Telemetry KPI Grid -->
          <div class="grid-cols-2" style="margin-bottom: var(--space-4);">
            <div class="card" style="padding: var(--space-3); background: var(--bg-surface-elevated);">
              <span class="card-label">Active Users</span>
              <div id="lt-live-users" class="card-value" style="font-size: var(--font-2xl);">-</div>
              <div class="card-subtext">Spawned by Locust</div>
            </div>

            <div class="card" style="padding: var(--space-3); background: var(--bg-surface-elevated);">
              <span class="card-label">Client RPS</span>
              <div id="lt-live-rps" class="card-value" style="font-size: var(--font-2xl);">-</div>
              <div class="card-subtext">Generated request rate</div>
            </div>
          </div>

          <!-- Server vs Client Latency Distinction -->
          <div class="callout callout-info" style="margin-bottom: var(--space-4);">
            <div style="width: 100%;">
              <div class="callout-title" style="margin-bottom: 6px;">Latency Comparison (Why they differ)</div>
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); font-size: var(--font-xs);">
                <div>
                  <span class="text-secondary">Client-Side (Locust):</span><br/>
                  <strong id="lt-client-latency" class="mono text-cyan" style="font-size: var(--font-base);">-</strong>
                  <p style="font-size: 11px; margin-top: 2px;">Includes TCP handshake, queueing & network RTT.</p>
                </div>
                <div>
                  <span class="text-secondary">Server-Side (FastAPI):</span><br/>
                  <strong id="lt-server-latency" class="mono text-cyan" style="font-size: var(--font-base);">-</strong>
                  <p style="font-size: 11px; margin-top: 2px;">Pure internal middleware processing time.</p>
                </div>
              </div>
            </div>
          </div>

          <!-- Live Run Summary Numbers -->
          <div style="display: flex; justify-content: space-between; font-size: var(--font-sm); border-top: 1px solid var(--border-subtle); padding-top: var(--space-3);">
            <span>Requests: <strong id="lt-live-reqs" class="mono">-</strong></span>
            <span>Success: <strong id="lt-live-success" class="mono text-success">-</strong></span>
            <span>Fails: <strong id="lt-live-fails" class="mono text-danger">-</strong></span>
            <span>Cache Hits: <strong id="lt-live-hits" class="mono text-cyan">-</strong></span>
          </div>
        </div>
      </div>

      <!-- Side-by-Side Comparison Panel (Shown when 2 history rows are selected) -->
      <div id="lt-compare-panel" class="card hidden" style="margin-bottom: var(--space-6);">
        <div class="card-header">
          <div>
            <span class="card-label">Side-by-Side Run Comparison</span>
            <h3 style="font-size: var(--font-base); margin-top: 2px;">Client-Side (Locust) vs Server-Side (FastAPI)</h3>
          </div>
          <button id="btn-clear-compare" class="btn btn-outline btn-sm">Clear Selection</button>
        </div>
        <div class="grid-cols-2" style="margin-bottom: 0; align-items: start;">
          <div class="table-responsive">
            <table class="table" style="font-size: var(--font-xs);">
              <thead>
                <tr>
                  <th>Metric</th>
                  <th id="cmp-col-a">Run A</th>
                  <th id="cmp-col-b">Run B</th>
                </tr>
              </thead>
              <tbody id="cmp-table-body"></tbody>
            </table>
          </div>
          <div class="chart-container" style="height: 240px;">
            <canvas id="chart-compare-runs"></canvas>
          </div>
        </div>
      </div>

      <!-- Historical Test Runs Table -->
      <div class="card">
        <div class="card-header">
          <div style="display: flex; align-items: center; gap: var(--space-3);">
            <span class="card-label">Historical Test Runs (Select 2 to Compare)</span>
            <span class="badge badge-instance-unknown">load_test_runs</span>
          </div>
          <button id="btn-refresh-history" class="btn btn-secondary btn-sm">↻ Refresh</button>
        </div>

        <div class="table-responsive">
          <table class="table">
            <thead>
              <tr>
                <th>Compare</th>
                <th>Run ID</th>
                <th>Scenario</th>
                <th>Endpoint</th>
                <th>Cache</th>
                <th>Users</th>
                <th>Duration</th>
                <th>Avg RPS</th>
                <th>Locust Avg (Client)</th>
                <th>Server Avg (FastAPI)</th>
                <th>Cache Hits</th>
                <th>Status</th>
                <th>Started At</th>
              </tr>
            </thead>
            <tbody id="table-history-body">
              <tr>
                <td colspan="13" style="text-align: center; color: var(--text-muted); padding: var(--space-6);">
                  No test runs recorded yet. Start a test above to record real telemetry.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  _setupListeners() {
    const form = document.getElementById('form-loadtest');
    const btnStop = document.getElementById('btn-stop-test');
    const btnCompare = document.getElementById('btn-compare-workflow');
    const btnReset = document.getElementById('btn-reset-metrics');
    const btnRefreshHistory = document.getElementById('btn-refresh-history');
    const btnClearCompare = document.getElementById('btn-clear-compare');
    const endpointSel = document.getElementById('lt-endpoint');
    const scenarioSel = document.getElementById('lt-scenario');

    if (endpointSel) {
      endpointSel.addEventListener('change', () => this._syncAllowedMethods());
    }
    if (scenarioSel) {
      scenarioSel.addEventListener('change', () => this._syncScenarioDefaults());
    }
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        await this._handleStartTest();
      });
    }
    if (btnStop) {
      btnStop.addEventListener('click', async () => {
        await this._handleStopTest();
      });
    }
    if (btnCompare) {
      btnCompare.addEventListener('click', async () => {
        await this._handleCompareWorkflow();
      });
    }
    if (btnReset) {
      btnReset.addEventListener('click', async () => {
        await this._handleResetMetrics();
      });
    }
    if (btnRefreshHistory) {
      btnRefreshHistory.addEventListener('click', () => {
        this._loadHistory();
      });
    }
    if (btnClearCompare) {
      btnClearCompare.addEventListener('click', () => {
        state.update('loadtest', { selectedCompareIds: [] });
        this._renderHistoryRows();
        this._renderComparisonPanel();
      });
    }
  }

  _subscribeState() {
    this.unsubscribe = state.subscribe('loadtest', () => {
      this.paint();
    });
  }

  paint() {
    const lt = state.get('loadtest') || {};
    this._applyConfigToForm(lt.config);
    this._updateLivePanel(lt.currentRun);
  }

  async _loadConfig() {
    try {
      const { data } = await api.getLoadTestConfig();
      if (data) {
        state.update('loadtest', { config: data });
      }
    } catch (_) {}
  }

  _applyConfigToForm(cfg) {
    if (!cfg) return;
    const scenarioSel = document.getElementById('lt-scenario');
    const endpointSel = document.getElementById('lt-endpoint');
    if (!scenarioSel || !endpointSel) return;

    if (scenarioSel.options.length === 0 && Array.isArray(cfg.scenarios)) {
      cfg.scenarios.forEach((sc) => {
        const opt = el('option', { value: sc }, sc);
        scenarioSel.appendChild(opt);
      });
    }

    if (endpointSel.options.length === 0 && Array.isArray(cfg.endpoints)) {
      cfg.endpoints.forEach((ep) => {
        const opt = el('option', { value: ep.endpoint }, ep.endpoint);
        endpointSel.appendChild(opt);
      });
      this._syncAllowedMethods();
    }

    if (cfg.limits) {
      const usersInput = document.getElementById('lt-users');
      const spawnInput = document.getElementById('lt-spawn');
      const durInput = document.getElementById('lt-duration');

      if (cfg.limits.max_users != null && usersInput) {
        usersInput.max = String(cfg.limits.max_users);
        setText('#lt-max-users-lbl', `Max ${cfg.limits.max_users}`);
      }
      if (cfg.limits.max_spawn_rate != null && spawnInput) {
        spawnInput.max = String(cfg.limits.max_spawn_rate);
        setText('#lt-max-spawn-lbl', `Max ${cfg.limits.max_spawn_rate}/s`);
      }
      if (cfg.limits.max_duration_s != null && durInput) {
        durInput.max = String(cfg.limits.max_duration_s);
        setText('#lt-max-dur-lbl', `Max ${cfg.limits.max_duration_s}s`);
      }
    }

    if (cfg.target_host) {
      setText('#lt-target-host', cfg.target_host);
    }
  }

  _syncAllowedMethods() {
    const cfg = state.get('loadtest')?.config;
    const endpointSel = document.getElementById('lt-endpoint');
    const methodSel = document.getElementById('lt-method');
    if (!cfg || !endpointSel || !methodSel) return;

    const chosen = endpointSel.value;
    const entry = (cfg.endpoints || []).find((e) => e.endpoint === chosen);
    const methods = entry ? entry.methods : ['GET'];

    const prev = methodSel.value;
    methodSel.innerHTML = '';
    methods.forEach((m) => {
      methodSel.appendChild(el('option', { value: m }, m));
    });
    if (methods.includes(prev)) {
      methodSel.value = prev;
    }
  }

  _syncScenarioDefaults() {
    const scenarioSel = document.getElementById('lt-scenario');
    const endpointSel = document.getElementById('lt-endpoint');
    if (!scenarioSel || !endpointSel) return;
    const sc = scenarioSel.value;
    if (sc === 'health_baseline' && [...endpointSel.options].some((o) => o.value === '/api/health')) {
      endpointSel.value = '/api/health';
    } else if (sc === 'crud_mixed' && [...endpointSel.options].some((o) => o.value === '/api/test-records')) {
      endpointSel.value = '/api/test-records';
    } else if ((sc === 'read_heavy' || sc === 'cached_vs_uncached') && [...endpointSel.options].some((o) => o.value === '/api/data')) {
      endpointSel.value = '/api/data';
    }
    this._syncAllowedMethods();
  }

  _readFormPayload() {
    return {
      scenario: document.getElementById('lt-scenario').value || 'read_heavy',
      endpoint: document.getElementById('lt-endpoint').value || '/api/data',
      method: document.getElementById('lt-method').value || 'GET',
      users: parseInt(document.getElementById('lt-users').value, 10),
      spawn_rate: parseInt(document.getElementById('lt-spawn').value, 10),
      duration_s: parseInt(document.getElementById('lt-duration').value, 10),
      cache_enabled: document.getElementById('lt-cache').value === 'true',
    };
  }

  async _handleStartTest() {
    const payload = this._readFormPayload();
    try {
      const res = await api.startLoadTest(payload);
      showToast(`Load test started! Run ID: ${fmt(res.data?.run_id)}`, 'success');
      await this._syncStatus();
      this._startStatusPolling();
    } catch (err) {
      showToast(`Failed to start test: ${err.message}`, 'danger');
    }
  }

  async _handleCompareWorkflow() {
    const payload = this._readFormPayload();
    try {
      const res = await api.compareLoadTest(payload);
      showToast(`Started uncached vs cached comparison! Group run: ${fmt(res.data?.run_id)}`, 'info');
      await this._syncStatus();
      this._startStatusPolling();
    } catch (err) {
      showToast(`Compare failed: ${err.message}`, 'danger');
    }
  }

  async _handleStopTest() {
    try {
      await api.stopLoadTest();
      showToast('Load test stop requested', 'warning');
      await this._syncStatus();
      await this._loadHistory();
    } catch (err) {
      showToast(`Failed to stop test: ${err.message}`, 'danger');
    }
  }

  async _handleResetMetrics() {
    if (!confirm('Reset live Redis metric keys (cp:*)? Saved PostgreSQL load-test history will not be deleted.')) {
      return;
    }
    try {
      const res = await api.resetMetrics();
      showToast(`Cleared ${fmt(res.data?.deleted_keys)} Redis metric keys`, 'success');
      state.update('loadtest', { currentRun: null });
      this.paint();
    } catch (err) {
      showToast(`Metrics reset failed: ${err.message}`, 'danger');
    }
  }

  async _syncStatus() {
    try {
      const { data } = await api.getLoadTestStatus();
      const isRunning = Boolean(data && data.running && data.run && ACTIVE_STATUSES.includes(data.run.status));
      if (isRunning) {
        state.update('loadtest', { currentRun: data.run });
        this._startStatusPolling();
      } else {
        const hadRun = Boolean(state.get('loadtest')?.currentRun);
        state.update('loadtest', { currentRun: null });
        this._stopStatusPolling();
        if (hadRun) {
          this._loadHistory();
        }
      }
    } catch (_) {}
  }

  _startStatusPolling() {
    if (this.statusPollTimer) return;
    this.statusPollTimer = setInterval(() => {
      this._syncStatus();
    }, 2000);
  }

  _stopStatusPolling() {
    if (this.statusPollTimer) {
      clearInterval(this.statusPollTimer);
      this.statusPollTimer = null;
    }
  }

  _updateLivePanel(run) {
    const startBtn = document.getElementById('btn-start-test');
    const stopBtn = document.getElementById('btn-stop-test');
    const bar = document.getElementById('lt-progress-bar');

    const active = Boolean(run && ACTIVE_STATUSES.includes(run.status));
    if (startBtn) startBtn.disabled = active;
    if (stopBtn) stopBtn.disabled = !active;

    if (!active) {
      setText('#lt-status-badge', 'Idle');
      const badge = document.getElementById('lt-status-badge');
      if (badge) badge.className = 'badge badge-instance-unknown';
      setText('#lt-elapsed', '-');
      setText('#lt-total-dur', '-');
      setText('#lt-progress-pct', '-');
      if (bar) bar.style.width = '0%';
      setText('#lt-live-users', '-');
      setText('#lt-live-rps', '-');
      setText('#lt-client-latency', '-');
      setText('#lt-server-latency', '-');
      setText('#lt-live-reqs', '-');
      setText('#lt-live-success', '-');
      setText('#lt-live-fails', '-');
      setText('#lt-live-hits', '-');
      return;
    }

    setText('#lt-status-badge', fmt(run.status).toUpperCase());
    const badge = document.getElementById('lt-status-badge');
    if (badge) {
      badge.className = 'badge badge-status-2xx';
    }

    const elapsed = run.elapsed_s ?? 0;
    const totalDur = run.duration_s ?? null;
    const pct = totalDur && totalDur > 0 ? Math.min(100, Math.round((elapsed / totalDur) * 100)) : 0;

    setText('#lt-elapsed', `${Math.round(elapsed)}s`);
    setText('#lt-total-dur', totalDur ? `${totalDur}s` : '-');
    setText('#lt-progress-pct', totalDur ? `${pct}%` : '-');
    if (bar) bar.style.width = `${pct}%`;

    setText('#lt-live-users', fmt(run.current_users));
    setText('#lt-live-rps', fmt(run.current_rps, { digits: 1 }));
    setText('#lt-client-latency', formatDuration(run.client_avg_ms));
    setText('#lt-server-latency', formatDuration(run.server_avg_ms));
    setText('#lt-live-reqs', formatNumber(run.total_requests));
    setText('#lt-live-success', formatNumber(run.successful_requests));
    setText('#lt-live-fails', formatNumber(run.failed_requests));
    setText('#lt-live-hits', formatNumber(run.cache_hits));
  }

  async _loadHistory() {
    try {
      const { data } = await api.getLoadTestResults(20);
      this.historyItems = (data && data.items) || [];
      this._renderHistoryRows();
      this._renderComparisonPanel();
    } catch (_) {}
  }

  _renderHistoryRows() {
    const tbody = document.getElementById('table-history-body');
    if (!tbody) return;

    const selected = state.get('loadtest')?.selectedCompareIds || [];
    if (this.historyItems.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="13" style="text-align: center; color: var(--text-muted); padding: var(--space-6);">
            No past test runs found. Start a load test to generate records.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = '';
    this.historyItems.forEach((item) => {
      const idStr = item.id ? String(item.id) : '';
      const checkbox = el('input', {
        type: 'checkbox',
        checked: selected.includes(idStr),
        onChange: (e) => {
          const cur = [...(state.get('loadtest')?.selectedCompareIds || [])];
          if (e.target.checked) {
            if (cur.length >= 2) cur.shift();
            if (!cur.includes(idStr)) cur.push(idStr);
          } else {
            const idx = cur.indexOf(idStr);
            if (idx >= 0) cur.splice(idx, 1);
          }
          state.update('loadtest', { selectedCompareIds: cur });
          this._renderHistoryRows();
          this._renderComparisonPanel();
        },
      });

      const statusCls = item.status === 'completed' ? 'badge-status-2xx' : 'badge-status-4xx';
      const cacheLabel = item.cache_enabled ? 'ON' : 'OFF';
      const tr = el(
        'tr',
        {},
        el('td', {}, checkbox),
        el('td', {}, el('code', { className: 'mono text-cyan' }, idStr ? idStr.substring(0, 8) : '-')),
        el('td', {}, el('strong', {}, fmt(item.scenario))),
        el('td', {}, el('code', { className: 'mono' }, fmt(item.endpoint))),
        el('td', {}, el('span', { className: `badge ${item.cache_enabled ? 'badge-cache-hit' : 'badge-cache-bypass'}` }, cacheLabel)),
        el('td', { className: 'mono' }, fmt(item.users)),
        el('td', { className: 'mono' }, item.duration_s == null ? '-' : `${item.duration_s}s`),
        el('td', { className: 'mono' }, fmt(item.rps_avg, { digits: 1 })),
        el('td', { className: 'mono text-cyan' }, formatDuration(item.client_avg_ms)),
        el('td', { className: 'mono text-blue' }, formatDuration(item.server_avg_ms)),
        el('td', { className: 'mono text-success' }, formatNumber(item.cache_hits)),
        el('td', {}, el('span', { className: `badge ${statusCls}` }, fmt(item.status))),
        el('td', { style: 'font-size: var(--font-xs);' }, formatDateTime(item.started_at))
      );
      tbody.appendChild(tr);
    });
  }

  _renderComparisonPanel() {
    const panel = document.getElementById('lt-compare-panel');
    const tbody = document.getElementById('cmp-table-body');
    if (!panel || !tbody) return;

    const selected = state.get('loadtest')?.selectedCompareIds || [];
    if (selected.length !== 2) {
      panel.classList.add('hidden');
      return;
    }

    const runA = this.historyItems.find((i) => i.id === selected[0]);
    const runB = this.historyItems.find((i) => i.id === selected[1]);
    if (!runA || !runB) {
      panel.classList.add('hidden');
      return;
    }

    panel.classList.remove('hidden');
    setText('#cmp-col-a', `${runA.id.substring(0, 8)} (${runA.cache_enabled ? 'Cached' : 'Uncached'})`);
    setText('#cmp-col-b', `${runB.id.substring(0, 8)} (${runB.cache_enabled ? 'Cached' : 'Uncached'})`);

    const rows = [
      ['Scenario', fmt(runA.scenario), fmt(runB.scenario)],
      ['Total Requests', formatNumber(runA.total_requests), formatNumber(runB.total_requests)],
      ['Avg RPS', fmt(runA.rps_avg, { digits: 1 }), fmt(runB.rps_avg, { digits: 1 })],
      ['Client Avg (Locust)', formatDuration(runA.client_avg_ms), formatDuration(runB.client_avg_ms)],
      ['Client p95 (Locust)', formatDuration(runA.client_p95_ms), formatDuration(runB.client_p95_ms)],
      ['Server Avg (FastAPI)', formatDuration(runA.server_avg_ms), formatDuration(runB.server_avg_ms)],
      ['Cache Hits', formatNumber(runA.cache_hits), formatNumber(runB.cache_hits)],
      ['Cache Misses', formatNumber(runA.cache_misses), formatNumber(runB.cache_misses)],
      ['DB Queries', formatNumber(runA.db_queries), formatNumber(runB.db_queries)],
    ];

    tbody.innerHTML = '';
    rows.forEach(([label, valA, valB]) => {
      tbody.appendChild(
        el(
          'tr',
          {},
          el('td', {}, el('strong', {}, label)),
          el('td', { className: 'mono text-cyan' }, valA),
          el('td', { className: 'mono text-blue' }, valB)
        )
      );
    });

    // Overlay response-time chart
    const canvas = document.getElementById('chart-compare-runs');
    if (canvas && window.Chart) {
      if (this.compareChart) this.compareChart.destroy();
      const colors = charts.getColors();
      const tsA = runA.timeseries?.items || [];
      const tsB = runB.timeseries?.items || [];
      const maxLen = Math.max(tsA.length, tsB.length);
      const labels = Array.from({ length: maxLen }, (_, i) => `${(tsA[i]?.t_s ?? tsB[i]?.t_s ?? (i + 1) * 5)}s`);

      this.compareChart = new window.Chart(canvas.getContext('2d'), {
        type: 'line',
        data: {
          labels,
          datasets: [
            {
              label: `Run A Client (${runA.cache_enabled ? 'Cached' : 'Uncached'})`,
              data: tsA.map((p) => p.client_avg_ms ?? null),
              borderColor: colors.cyan,
              tension: 0.25,
            },
            {
              label: `Run B Client (${runB.cache_enabled ? 'Cached' : 'Uncached'})`,
              data: tsB.map((p) => p.client_avg_ms ?? null),
              borderColor: colors.purple,
              tension: 0.25,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            x: { grid: { color: colors.grid }, ticks: { color: colors.text } },
            y: { beginAtZero: true, grid: { color: colors.grid }, ticks: { color: colors.text } },
          },
          plugins: {
            legend: { labels: { color: colors.text, font: { size: 11 } } },
          },
        },
      });
    }
  }
}
