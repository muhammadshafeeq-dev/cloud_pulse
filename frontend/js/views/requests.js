/**
 * CloudPulse Live Requests View (Section C)
 * Real-time tabular request feed with instance badges, latency indicators & filters
 */

import { state } from '../state.js';
import { formatDuration, formatTime, getInstanceMeta, createElement } from '../utils.js';

export class RequestsView {
  constructor() {
    this.container = document.getElementById('view-requests');
    this.unsubscribe = null;
  }

  mount() {
    this._render();
    this._setupListeners();
    this._subscribeState();
    this._refreshTable();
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
            <span class="brand-icon">📋</span>
            Live Request Stream
          </h1>
          <p class="section-subtitle">Real-time sampled telemetry dispatched across backend targets</p>
        </div>
        <div style="display: flex; align-items: center; gap: var(--space-3);">
          <span id="req-sampling-badge" class="badge badge-instance-unknown">Showing 0 of 0 requests</span>
          <button id="btn-toggle-pause" class="btn btn-secondary btn-sm">
            <span id="btn-pause-text">⏸ Pause Stream</span>
          </button>
          <button id="btn-clear-requests" class="btn btn-secondary btn-sm">
            <span>🗑 Clear</span>
          </button>
        </div>
      </div>

      <!-- Filters & Search Toolbar -->
      <div class="card" style="padding: var(--space-4); margin-bottom: var(--space-4);">
        <div style="display: flex; flex-wrap: wrap; gap: var(--space-4); align-items: center; justify-content: space-between;">
          <!-- Search input -->
          <div style="flex: 1; min-width: 240px;">
            <input id="req-search" type="text" class="form-input" style="width: 100%;" placeholder="Search by Path, Request ID, or Run ID..." />
          </div>

          <!-- Status Filter -->
          <div style="display: flex; align-items: center; gap: var(--space-2);">
            <label class="form-label" for="req-filter-status" style="margin: 0;">Status:</label>
            <select id="req-filter-status" class="form-select" style="padding: var(--space-1) var(--space-3);">
              <option value="all">All Statuses</option>
              <option value="2xx">2xx Success</option>
              <option value="4xx">4xx Client Error</option>
              <option value="5xx">5xx Server Error</option>
            </select>
          </div>

          <!-- Instance Filter -->
          <div style="display: flex; align-items: center; gap: var(--space-2);">
            <label class="form-label" for="req-filter-instance" style="margin: 0;">Instance:</label>
            <select id="req-filter-instance" class="form-select" style="padding: var(--space-1) var(--space-3);">
              <option value="all">All Backends</option>
              <option value="backend-a">backend-a</option>
              <option value="backend-b">backend-b</option>
            </select>
          </div>
        </div>
      </div>

      <!-- Live Requests Table -->
      <div class="table-responsive">
        <table class="table">
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Request ID</th>
              <th>Backend Target</th>
              <th>Method</th>
              <th>Path</th>
              <th>Status</th>
              <th>Latency</th>
              <th>Cache</th>
              <th>DB Status</th>
            </tr>
          </thead>
          <tbody id="table-requests-body">
            <tr>
              <td colspan="9" style="text-align: center; color: var(--text-muted); padding: var(--space-6);">
                Waiting for incoming workload traffic... (Polls and WebSocket live stream)
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
  }

  _setupListeners() {
    const btnPause = document.getElementById('btn-toggle-pause');
    const btnClear = document.getElementById('btn-clear-requests');
    const searchInput = document.getElementById('req-search');
    const statusSelect = document.getElementById('req-filter-status');
    const instanceSelect = document.getElementById('req-filter-instance');

    if (btnPause) {
      btnPause.addEventListener('click', () => {
        const reqState = state.get('requests');
        const nextPaused = !reqState.isPaused;
        state.update('requests', { isPaused: nextPaused });
        const btnText = document.getElementById('btn-pause-text');
        if (btnText) btnText.textContent = nextPaused ? '▶ Resume Stream' : '⏸ Pause Stream';
      });
    }

    if (btnClear) {
      btnClear.addEventListener('click', () => {
        state.update('requests', { items: [], totalSampled: 0 });
        this._refreshTable();
      });
    }

    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        state.update('requests', { searchQuery: e.target.value });
        this._refreshTable();
      });
    }

    if (statusSelect) {
      statusSelect.addEventListener('change', (e) => {
        state.update('requests', { filterStatus: e.target.value });
        this._refreshTable();
      });
    }

    if (instanceSelect) {
      instanceSelect.addEventListener('change', (e) => {
        state.update('requests', { filterInstance: e.target.value });
        this._refreshTable();
      });
    }
  }

  _subscribeState() {
    this.unsubscribe = state.subscribe('requests', () => {
      this._refreshTable();
    });
  }

  _refreshTable() {
    const tbody = document.getElementById('table-requests-body');
    const badgeSampling = document.getElementById('req-sampling-badge');
    if (!tbody) return;

    const reqState = state.get('requests');
    const items = reqState.items || [];
    const query = (reqState.searchQuery || '').toLowerCase();
    const filterStatus = reqState.filterStatus || 'all';
    const filterInstance = reqState.filterInstance || 'all';

    // Update sampling indicator (Section 4.2)
    if (badgeSampling) {
      badgeSampling.textContent = `Showing ${items.length} of ${reqState.totalGlobal || items.length} requests (sampled)`;
    }

    // Apply client filters
    const filtered = items.filter(req => {
      if (query) {
        const matchPath = req.path && req.path.toLowerCase().includes(query);
        const matchId = req.request_id && req.request_id.toLowerCase().includes(query);
        const matchRun = req.run_id && req.run_id.toLowerCase().includes(query);
        if (!matchPath && !matchId && !matchRun) return false;
      }

      if (filterStatus !== 'all') {
        const status = Number(req.status || 200);
        if (filterStatus === '2xx' && (status < 200 || status >= 300)) return false;
        if (filterStatus === '4xx' && (status < 400 || status >= 500)) return false;
        if (filterStatus === '5xx' && status < 500) return false;
      }

      if (filterInstance !== 'all') {
        const inst = String(req.instance_id || '').toLowerCase();
        if (!inst.includes(filterInstance)) return false;
      }

      return true;
    });

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="9" style="text-align: center; color: var(--text-muted); padding: var(--space-6);">
            ${items.length === 0 ? 'No requests logged yet. Trigger traffic or run a load test.' : 'No requests match the active filter criteria.'}
          </td>
        </tr>
      `;
      return;
    }

    // Construct table rows securely using DOM API (no innerHTML with untrusted data)
    tbody.innerHTML = '';
    filtered.slice(0, 100).forEach(req => {
      const tr = document.createElement('tr');

      // Timestamp
      const tdTime = createElement('td', 'mono', formatTime(req.timestamp || req.ts || Date.now()));
      tr.appendChild(tdTime);

      // Request ID
      const tdId = createElement('td');
      const codeId = createElement('code', 'mono text-cyan', (req.request_id || 'req-unknown').substring(0, 8));
      tdId.appendChild(codeId);
      tr.appendChild(tdId);

      // Backend Instance Target
      const tdInst = createElement('td');
      const meta = getInstanceMeta(req.instance_id);
      const spanInst = createElement('span', `badge ${meta.badgeClass}`, meta.label);
      tdInst.appendChild(spanInst);
      tr.appendChild(tdInst);

      // Method
      const tdMethod = createElement('td');
      const method = (req.method || 'GET').toUpperCase();
      const spanMethod = createElement('span', `badge badge-method-${method.toLowerCase()}`, method);
      tdMethod.appendChild(spanMethod);
      tr.appendChild(tdMethod);

      // Path
      const tdPath = createElement('td');
      const codePath = createElement('code', 'mono', req.path || '/api/data');
      tdPath.appendChild(codePath);
      tr.appendChild(tdPath);

      // Status
      const tdStatus = createElement('td');
      const statusCode = Number(req.status || 200);
      let statusClass = 'badge-status-2xx';
      if (statusCode >= 400 && statusCode < 500) statusClass = 'badge-status-4xx';
      if (statusCode >= 500) statusClass = 'badge-status-5xx';
      const spanStatus = createElement('span', `badge ${statusClass}`, String(statusCode));
      tdStatus.appendChild(spanStatus);
      tr.appendChild(tdStatus);

      // Latency with color indicator
      const tdDur = createElement('td', 'mono');
      const durMs = Number(req.duration_ms || 0);
      tdDur.textContent = formatDuration(durMs);
      if (durMs > 200) tdDur.className += ' text-danger';
      else if (durMs > 50) tdDur.className += ' text-warning';
      else tdDur.className += ' text-success';
      tr.appendChild(tdDur);

      // Cache Status
      const tdCache = createElement('td');
      const cStatus = (req.cache_status || 'BYPASS').toUpperCase();
      let cClass = 'badge-cache-bypass';
      if (cStatus === 'HIT') cClass = 'badge-cache-hit';
      if (cStatus === 'MISS') cClass = 'badge-cache-miss';
      const spanCache = createElement('span', `badge ${cClass}`, cStatus);
      tdCache.appendChild(spanCache);
      tr.appendChild(tdCache);

      // DB Status
      const tdDb = createElement('td');
      const dbStatus = req.db_status || 'N/A';
      const spanDb = createElement('span', 'mono text-muted', dbStatus);
      tdDb.appendChild(spanDb);
      tr.appendChild(tdDb);

      tbody.appendChild(tr);
    });
  }
}
