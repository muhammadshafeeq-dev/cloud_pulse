/**
 * CloudPulse Live Requests View (Section C)
 * Real-time tabular request feed with instance badges, sorting, pagination & filters
 */

import { state } from '../state.js';
import { formatDuration, formatTime, getInstanceMeta, el, fmt, debounce } from '../utils.js';

export class RequestsView {
  constructor() {
    this.container = document.getElementById('view-requests');
    this.unsubscribeReqs = null;
    this.unsubscribeInst = null;
    this.sortField = 'ts';
    this.sortAsc = false;
  }

  mount() {
    this._render();
    this._setupListeners();
    this._subscribeState();
    this.paint();
  }

  unmount() {
    if (this.unsubscribeReqs) {
      this.unsubscribeReqs();
      this.unsubscribeReqs = null;
    }
    if (this.unsubscribeInst) {
      this.unsubscribeInst();
      this.unsubscribeInst = null;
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
          <span id="req-sampling-badge" class="badge badge-instance-unknown">Showing 0 of 0 requests (sampled)</span>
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
          <div style="flex: 1; min-width: 240px;">
            <input id="req-search" type="text" class="form-input" style="width: 100%;" placeholder="Search by Path, Request ID, or Run ID..." />
          </div>

          <div style="display: flex; align-items: center; gap: var(--space-2);">
            <label class="form-label" for="req-filter-status" style="margin: 0;">Status:</label>
            <select id="req-filter-status" class="form-select" style="padding: var(--space-1) var(--space-3);">
              <option value="all">All Statuses</option>
              <option value="2xx">2xx Success</option>
              <option value="4xx">4xx Client Error</option>
              <option value="5xx">5xx Server Error</option>
            </select>
          </div>

          <div style="display: flex; align-items: center; gap: var(--space-2);">
            <label class="form-label" for="req-filter-instance" style="margin: 0;">Instance:</label>
            <select id="req-filter-instance" class="form-select" style="padding: var(--space-1) var(--space-3);">
              <option value="all">All Backends</option>
            </select>
          </div>
        </div>
      </div>

      <!-- Live Requests Table -->
      <div class="table-responsive">
        <table class="table">
          <thead>
            <tr>
              <th data-sort="ts" style="cursor:pointer;">Timestamp ↕</th>
              <th>Request ID</th>
              <th data-sort="instance_id" style="cursor:pointer;">Backend Target ↕</th>
              <th data-sort="method" style="cursor:pointer;">Method ↕</th>
              <th>Path</th>
              <th data-sort="status" style="cursor:pointer;">Status ↕</th>
              <th data-sort="duration_ms" style="cursor:pointer;">Latency ↕</th>
              <th>Cache</th>
              <th>DB Status</th>
              <th>Run ID</th>
            </tr>
          </thead>
          <tbody id="table-requests-body"></tbody>
        </table>
      </div>

      <!-- Pagination Bar -->
      <div style="display: flex; justify-content: space-between; align-items: center; margin-top: var(--space-4);">
        <span id="req-page-info" style="font-size: var(--font-xs); color: var(--text-secondary);">Page 1</span>
        <div style="display: flex; gap: var(--space-2);">
          <button id="btn-req-prev" class="btn btn-secondary btn-sm" disabled>Previous</button>
          <button id="btn-req-next" class="btn btn-secondary btn-sm" disabled>Next Page</button>
        </div>
      </div>
    `;
  }

  _setupListeners() {
    const btnPause = document.getElementById('btn-toggle-pause');
    const btnClear = document.getElementById('btn-clear-requests');
    const searchInput = document.getElementById('req-search');
    const statusSelect = document.getElementById('req-filter-status');
    const instanceSelect = document.getElementById('req-filter-instance');
    const btnPrev = document.getElementById('btn-req-prev');
    const btnNext = document.getElementById('btn-req-next');

    if (btnPause) {
      btnPause.addEventListener('click', () => {
        const reqState = state.get('requests');
        state.update('requests', { isPaused: !reqState.isPaused });
      });
    }

    if (btnClear) {
      btnClear.addEventListener('click', () => {
        state.update('requests', { items: [], totalSampled: 0, page: 1 });
      });
    }

    if (searchInput) {
      const onSearch = debounce((val) => {
        state.update('requests', { searchQuery: val, page: 1 });
      }, 250);
      searchInput.addEventListener('input', (e) => onSearch(e.target.value));
    }

    if (statusSelect) {
      statusSelect.addEventListener('change', (e) => {
        state.update('requests', { filterStatus: e.target.value, page: 1 });
      });
    }

    if (instanceSelect) {
      instanceSelect.addEventListener('change', (e) => {
        state.update('requests', { filterInstance: e.target.value, page: 1 });
      });
    }

    if (btnPrev) {
      btnPrev.addEventListener('click', () => {
        const cur = state.get('requests').page || 1;
        if (cur > 1) state.update('requests', { page: cur - 1 });
      });
    }

    if (btnNext) {
      btnNext.addEventListener('click', () => {
        const cur = state.get('requests').page || 1;
        state.update('requests', { page: cur + 1 });
      });
    }

    this.container.querySelectorAll('th[data-sort]').forEach((th) => {
      th.addEventListener('click', () => {
        const field = th.dataset.sort;
        if (this.sortField === field) {
          this.sortAsc = !this.sortAsc;
        } else {
          this.sortField = field;
          this.sortAsc = true;
        }
        this._refreshTable();
      });
    });
  }

  _subscribeState() {
    this.unsubscribeReqs = state.subscribe('requests', () => this.paint());
    this.unsubscribeInst = state.subscribe('instances', () => this._syncInstanceFilterOptions());
  }

  paint() {
    this._restoreControls();
    this._syncInstanceFilterOptions();
    this._refreshTable();
  }

  _restoreControls() {
    const reqState = state.get('requests');
    const searchInput = document.getElementById('req-search');
    const statusSelect = document.getElementById('req-filter-status');
    const instanceSelect = document.getElementById('req-filter-instance');
    const btnText = document.getElementById('btn-pause-text');

    if (searchInput && searchInput.value !== (reqState.searchQuery || '')) {
      searchInput.value = reqState.searchQuery || '';
    }
    if (statusSelect) statusSelect.value = reqState.filterStatus || 'all';
    if (instanceSelect) instanceSelect.value = reqState.filterInstance || 'all';
    if (btnText) btnText.textContent = reqState.isPaused ? '▶ Resume Stream' : '⏸ Pause Stream';
  }

  _syncInstanceFilterOptions() {
    const instanceSelect = document.getElementById('req-filter-instance');
    if (!instanceSelect) return;

    const reqState = state.get('requests');
    const selected = reqState.filterInstance || 'all';
    const instances = Object.keys(state.get('instances') || {});

    const allOpt = el('option', { value: 'all' }, 'All Backends');
    const opts = [allOpt, ...instances.map((id) => el('option', { value: id }, getInstanceMeta(id).label))];
    instanceSelect.replaceChildren(...opts);

    if (selected === 'all' || instances.includes(selected)) {
      instanceSelect.value = selected;
    }
  }

  _refreshTable() {
    const tbody = document.getElementById('table-requests-body');
    const badgeSampling = document.getElementById('req-sampling-badge');
    const pageInfo = document.getElementById('req-page-info');
    const btnPrev = document.getElementById('btn-req-prev');
    const btnNext = document.getElementById('btn-req-next');
    if (!tbody) return;

    const reqState = state.get('requests');
    const items = reqState.items || [];
    const query = (reqState.searchQuery || '').toLowerCase();
    const filterStatus = reqState.filterStatus || 'all';
    const filterInstance = reqState.filterInstance || 'all';
    const pageSize = reqState.pageSize || 15;
    let page = reqState.page || 1;

    if (badgeSampling) {
      const shown = reqState.shown ?? items.length;
      const totalGlobal = reqState.totalGlobal ?? items.length;
      badgeSampling.textContent = `Showing ${shown} of ${totalGlobal} (sampled)`;
    }

    const filtered = items.filter((req) => {
      if (query) {
        const matchPath = req.path && req.path.toLowerCase().includes(query);
        const matchId = req.request_id && req.request_id.toLowerCase().includes(query);
        const matchRun = req.run_id && req.run_id.toLowerCase().includes(query);
        if (!matchPath && !matchId && !matchRun) return false;
      }

      if (filterStatus !== 'all') {
        if (req.status === null || req.status === undefined) return false;
        const status = Number(req.status);
        if (filterStatus === '2xx' && (status < 200 || status >= 300)) return false;
        if (filterStatus === '4xx' && (status < 400 || status >= 500)) return false;
        if (filterStatus === '5xx' && status < 500) return false;
      }

      if (filterInstance !== 'all') {
        const inst = String(req.instance_id || '').toLowerCase();
        if (!inst.includes(filterInstance.toLowerCase())) return false;
      }

      return true;
    });

    // Sort
    const dir = this.sortAsc ? 1 : -1;
    const sorted = [...filtered].sort((a, b) => {
      const va = this.sortField === 'ts' ? Date.parse(a.ts || a.timestamp || '') || 0 : (a[this.sortField] ?? '');
      const vb = this.sortField === 'ts' ? Date.parse(b.ts || b.timestamp || '') || 0 : (b[this.sortField] ?? '');
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return 0;
    });

    const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
    if (page > totalPages) page = totalPages;
    const startIdx = (page - 1) * pageSize;
    const paged = sorted.slice(startIdx, startIdx + pageSize);

    if (pageInfo) pageInfo.textContent = `Page ${page} of ${totalPages} (${sorted.length} matching)`;
    if (btnPrev) btnPrev.disabled = page <= 1;
    if (btnNext) btnNext.disabled = page >= totalPages;

    if (paged.length === 0) {
      const emptyMsg = items.length === 0
        ? 'No requests logged yet. Trigger traffic or run a load test.'
        : 'No requests match the active filter criteria.';
      tbody.replaceChildren(
        el('tr', {}, el('td', { attrs: { colspan: 10 }, style: 'text-align: center; color: var(--text-muted); padding: var(--space-6);', text: emptyMsg }))
      );
      return;
    }

    tbody.replaceChildren(
      ...paged.map((req) => {
        const meta = getInstanceMeta(req.instance_id);
        const method = req.method ? String(req.method).toUpperCase() : '-';
        const statusCode = req.status !== null && req.status !== undefined ? Number(req.status) : null;
        let statusClass = 'badge-instance-unknown';
        if (statusCode !== null) {
          if (statusCode >= 500) statusClass = 'badge-status-5xx';
          else if (statusCode >= 400) statusClass = 'badge-status-4xx';
          else statusClass = 'badge-status-2xx';
        }

        const durMs = req.duration_ms;
        let durCls = 'mono';
        if (durMs !== null && durMs !== undefined) {
          if (durMs > 200) durCls += ' text-danger';
          else if (durMs > 50) durCls += ' text-warning';
          else durCls += ' text-success';
        }

        const cStatus = req.cache_status ? String(req.cache_status).toUpperCase() : '-';
        let cClass = 'badge-cache-bypass';
        if (cStatus === 'HIT') cClass = 'badge-cache-hit';
        else if (cStatus === 'MISS') cClass = 'badge-cache-miss';

        return el(
          'tr',
          {},
          el('td', { class: 'mono', text: formatTime(req.timestamp ?? req.ts) }),
          el('td', {}, el('code', { class: 'mono text-cyan', text: req.request_id ? String(req.request_id).substring(0, 8) : '-' })),
          el('td', {}, el('span', { class: `badge ${meta.badgeClass}`, text: meta.label })),
          el('td', {}, el('span', { class: `badge badge-method-${method.toLowerCase().replace(/[^a-z]/g, '')}`, text: method })),
          el('td', {}, el('code', { class: 'mono', text: fmt(req.path) })),
          el('td', {}, el('span', { class: `badge ${statusClass}`, text: statusCode !== null ? String(statusCode) : '-' })),
          el('td', { class: durCls, text: formatDuration(durMs) }),
          el('td', {}, el('span', { class: `badge ${cClass}`, text: cStatus })),
          el('td', {}, el('span', { class: 'mono text-muted', text: fmt(req.db_status) })),
          el('td', {}, el('code', { class: 'mono text-muted', text: req.run_id ? String(req.run_id).substring(0, 8) : '-' }))
        );
      })
    );
  }
}
