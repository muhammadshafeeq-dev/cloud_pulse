/**
 * CloudPulse Database View (Section E)
 * Application SQL Instrumentation vs PostgreSQL Native Statistics & Interactive CRUD Demo
 */

import { state } from '../state.js';
import { api } from '../api.js';
import { formatNumber, formatDuration, formatDateTime, setText, showToast, createElement, el, fmt, showError, clearError } from '../utils.js';

export class DatabaseView {
  constructor() {
    this.container = document.getElementById('view-database');
    this.unsubscribe = null;
    this.currentPage = 1;
  }

  mount() {
    this._render();
    this._setupListeners();
    this._subscribeState();
    this.paint();
    this._loadRecords();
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
            <span class="brand-icon">🗄️</span>
            Database Performance & CRUD Operations
          </h1>
          <p class="section-subtitle">Comparing Application-level SQLAlchemy listeners against PostgreSQL server-native statistics</p>
        </div>
        <div>
          <button id="btn-refresh-db" class="btn btn-secondary btn-sm">↻ Refresh Metrics</button>
        </div>
      </div>

      <!-- Application vs Native Comparison Callout -->
      <div id="db-error-slot"></div>
      <div class="callout callout-info">
        <div>
          <strong class="callout-title">Architectural Distinction: App Instrumentation vs Server-Native Stats</strong>
          <p style="font-size: var(--font-xs); margin-top: 4px;">
            Application metrics are measured via SQLAlchemy engine event listeners (<code class="mono">before_cursor_execute</code> / <code class="mono">after_cursor_execute</code>) inside each FastAPI process. PostgreSQL-native stats are queried directly from <code class="mono">pg_stat_database</code> and <code class="mono">pg_stat_activity</code>. They differ because PostgreSQL engine metrics account for internal server caches, background vacuums, and transactions across all connections.
          </p>
        </div>
      </div>

      <!-- Dual Monitoring Blocks (Application vs Native) -->
      <div class="grid-cols-2">
        <!-- Block 1: Application Instrumentation -->
        <div class="card" style="border-top: 4px solid var(--accent-cyan);">
          <div class="card-header">
            <div>
              <span class="card-label">Block 1: Application Instrumentation</span>
              <h3 style="font-size: var(--font-base); margin-top: 2px;">SQLAlchemy Engine Event Listeners</h3>
            </div>
            <span class="badge badge-instance-a">FastAPI App Layer</span>
          </div>

          <div class="grid-cols-2" style="margin-bottom: var(--space-3);">
            <div class="card" style="padding: var(--space-2); background: var(--bg-surface-elevated);">
              <span class="card-label">Total Queries (OK / Fail)</span>
              <div id="db-app-total" class="card-value" style="font-size: var(--font-xl);">-</div>
              <div class="card-subtext">
                <span>OK: <strong id="db-app-success" class="mono text-success">-</strong></span>
                <span> | Fail: <strong id="db-app-failures" class="mono text-danger">-</strong></span>
              </div>
            </div>
            <div class="card" style="padding: var(--space-2); background: var(--bg-surface-elevated);">
              <span class="card-label">Avg Execution</span>
              <div id="db-app-avg" class="card-value" style="font-size: var(--font-xl);">-</div>
            </div>
          </div>

          <!-- Operations Breakdown -->
          <div style="display: flex; justify-content: space-between; font-size: var(--font-xs); padding: var(--space-2) 0; border-top: 1px solid var(--border-subtle);">
            <span>SELECTs: <strong id="db-app-selects" class="mono text-cyan">-</strong></span>
            <span>INSERTs: <strong id="db-app-inserts" class="mono text-success">-</strong></span>
            <span>UPDATEs: <strong id="db-app-updates" class="mono text-warning">-</strong></span>
            <span>DELETEs: <strong id="db-app-deletes" class="mono text-danger">-</strong></span>
          </div>

          <!-- Slow Queries Section -->
          <div style="margin-top: var(--space-3); border-top: 1px solid var(--border-subtle); padding-top: var(--space-3);">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
              <span class="form-label" style="margin: 0;">Slow Queries (&gt;200ms threshold):</span>
              <span id="db-app-slow-count" class="badge badge-instance-unknown">-</span>
            </div>
            <div class="table-responsive" style="max-height: 140px; overflow-y: auto;">
              <table class="table" style="font-size: var(--font-xs);">
                <thead>
                  <tr>
                    <th>Duration</th>
                    <th>Query (Truncated SQL)</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody id="table-slow-queries">
                  <tr>
                    <td colspan="3" style="text-align: center; color: var(--text-muted); padding: var(--space-3);">
                      No slow-query data reported.
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <!-- Block 2: PostgreSQL Native Statistics -->
        <div class="card" style="border-top: 4px solid var(--accent-blue);">
          <div class="card-header">
            <div>
              <span class="card-label">Block 2: PostgreSQL Native Statistics</span>
              <h3 style="font-size: var(--font-base); margin-top: 2px;">pg_stat_database & pg_stat_activity</h3>
            </div>
            <span class="badge badge-instance-unknown">Engine Internal</span>
          </div>

          <div class="grid-cols-2" style="margin-bottom: var(--space-3);">
            <div class="card" style="padding: var(--space-2); background: var(--bg-surface-elevated);">
              <span class="card-label">Active Connections</span>
              <div id="pg-native-conns" class="card-value" style="font-size: var(--font-xl);">-</div>
              <div class="card-subtext">Pool capped at 10/backend</div>
            </div>
            <div class="card" style="padding: var(--space-2); background: var(--bg-surface-elevated);">
              <span class="card-label">Buffer Cache Hit Ratio</span>
              <div id="pg-native-hit-ratio" class="card-value" style="font-size: var(--font-xl);">-</div>
              <div class="card-subtext">RAM Buffer Hit Efficiency</div>
            </div>
          </div>

          <div style="display: flex; flex-direction: column; gap: var(--space-2); font-size: var(--font-xs); padding: var(--space-2) 0; border-top: 1px solid var(--border-subtle);">
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Transactions Committed (xact_commit):</span>
              <strong id="pg-native-commits" class="mono text-cyan">-</strong>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Transactions Rolled Back (xact_rollback):</span>
              <strong id="pg-native-rollbacks" class="mono text-danger">-</strong>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Disk Blocks Read (blks_read):</span>
              <strong id="pg-native-blks-read" class="mono">-</strong>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Tuples Returned (tup_returned):</span>
              <strong id="pg-native-tup-returned" class="mono text-cyan">-</strong>
            </div>
          </div>
        </div>
      </div>

      <!-- Interactive CRUD Demo Panel -->
      <div class="card" style="margin-top: var(--space-6);">
        <div class="card-header">
          <div style="display: flex; align-items: center; gap: var(--space-3);">
            <span class="card-label">Interactive CRUD Demo (<code class="mono">test_records</code> Table)</span>
            <span class="badge badge-instance-unknown">50,000+ Seeded Dataset</span>
          </div>
          <div style="display: flex; align-items: center; gap: var(--space-3);">
            <label style="font-size: var(--font-xs); display: flex; align-items: center; gap: 6px; cursor: pointer;">
              <input id="crud-cache-toggle" type="checkbox" />
              <span>Enable Redis Cache on Query (<code class="mono">?cache=true</code>)</span>
            </label>
          </div>
        </div>

        <!-- Create Record Form -->
        <form id="form-create-record" style="margin-bottom: var(--space-5); padding: var(--space-4); background: var(--bg-surface-elevated); border-radius: var(--radius-md);">
          <div style="font-size: var(--font-xs); font-weight: var(--font-semibold); text-transform: uppercase; margin-bottom: var(--space-3); color: var(--text-secondary);">
            Insert New Record into PostgreSQL
          </div>
          <div class="form-row">
            <div class="form-group" style="margin-bottom: 0;">
              <input id="rec-name" type="text" class="form-input" placeholder="Record Name (e.g. Node-Worker-01)" required />
            </div>
            <div class="form-group" style="margin-bottom: 0;">
              <input id="rec-desc" type="text" class="form-input" placeholder="Description..." required />
            </div>
            <div class="form-group" style="margin-bottom: 0;">
              <input id="rec-val" type="number" step="0.1" class="form-input" placeholder="Value (e.g. 42.5)" required />
            </div>
            <div class="form-group" style="margin-bottom: 0;">
              <select id="rec-cat" class="form-select">
                <option value="Compute">Compute</option>
                <option value="Database">Database</option>
                <option value="Cache">Cache</option>
                <option value="Network">Network</option>
                <option value="Storage">Storage</option>
              </select>
            </div>
            <button type="submit" class="btn btn-primary" style="height: 38px;">
              <span>+ Insert Record</span>
            </button>
          </div>
        </form>

        <!-- Records Table -->
        <div class="table-responsive">
          <table class="table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Name</th>
                <th>Description</th>
                <th>Category</th>
                <th>Value</th>
                <th>Source</th>
                <th>Created At</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="table-records-body">
              <tr>
                <td colspan="8" style="text-align: center; color: var(--text-muted); padding: var(--space-6);">
                  Loading test records from PostgreSQL...
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <!-- Pagination Bar -->
        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: var(--space-4);">
          <span id="records-page-info" style="font-size: var(--font-xs); color: var(--text-secondary);">Page 1</span>
          <div style="display: flex; gap: var(--space-2);">
            <button id="btn-rec-prev" class="btn btn-secondary btn-sm" disabled>Previous</button>
            <button id="btn-rec-next" class="btn btn-secondary btn-sm">Next Page</button>
          </div>
        </div>
      </div>
    `;
  }

  _setupListeners() {
    const btnRefresh = document.getElementById('btn-refresh-db');
    const formCreate = document.getElementById('form-create-record');
    const btnPrev = document.getElementById('btn-rec-prev');
    const btnNext = document.getElementById('btn-rec-next');
    const cacheToggle = document.getElementById('crud-cache-toggle');

    if (btnRefresh) {
      btnRefresh.addEventListener('click', () => {
        this._loadRecords();
      });
    }

    if (cacheToggle) {
      cacheToggle.addEventListener('change', () => {
        this._loadRecords();
      });
    }

    if (formCreate) {
      formCreate.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = document.getElementById('rec-name').value;
        const description = document.getElementById('rec-desc').value;
        const value = parseFloat(document.getElementById('rec-val').value);
        const category = document.getElementById('rec-cat').value;

        try {
          await api.createRecord({
            name,
            description,
            value,
            category,
            source: 'manual'
          });
          showToast(`Record "${name}" inserted successfully!`, 'success');
          formCreate.reset();
          this._loadRecords();
        } catch (err) {
          showToast(`Insert failed: ${err.message}`, 'danger');
        }
      });
    }

    if (btnPrev) {
      btnPrev.addEventListener('click', () => {
        if (this.currentPage > 1) {
          this.currentPage--;
          this._loadRecords();
        }
      });
    }

    if (btnNext) {
      btnNext.addEventListener('click', () => {
        this.currentPage++;
        this._loadRecords();
      });
    }
  }

  _subscribeState() {
    this.unsubscribe = state.subscribe('database', () => {
      this.paint();
    });
  }

  paint() {
    this._updateUI(state.get('database'));
  }

  _updateUI(db) {
    if (!db) return;

    const app = db.appMetrics || {};
    setText('#db-app-total', formatNumber(app.totalQueries));
    setText('#db-app-success', formatNumber(app.successCount));
    setText('#db-app-failures', formatNumber(app.failureCount));
    setText('#db-app-avg', formatDuration(app.avgDurationMs));

    const ops = app.operations || {};
    setText('#db-app-selects', formatNumber(ops.select));
    setText('#db-app-inserts', formatNumber(ops.insert));
    setText('#db-app-updates', formatNumber(ops.update));
    setText('#db-app-deletes', formatNumber(ops.delete));

    // Slow-query badge & table
    const slowBadge = document.getElementById('db-app-slow-count');
    if (slowBadge) {
      const slowCount = app.slowQueriesCount;
      const known = slowCount !== null && slowCount !== undefined && !Number.isNaN(slowCount);
      slowBadge.textContent = known ? `${formatNumber(slowCount)} detected` : '-';
      slowBadge.className = !known ? 'badge badge-instance-unknown' : (slowCount > 0 ? 'badge badge-status-4xx' : 'badge badge-status-2xx');
    }

    const slowTbody = document.getElementById('table-slow-queries');
    if (slowTbody) {
      const list = Array.isArray(app.slowQueriesList) ? app.slowQueriesList : [];
      if (list.length === 0) {
        slowTbody.replaceChildren(
          el('tr', {}, el('td', { style: 'text-align: center; color: var(--text-muted); padding: var(--space-3);', attrs: { colspan: 3 }, text: 'No slow queries recorded.' }))
        );
      } else {
        slowTbody.replaceChildren(
          ...list.map((sq) =>
            el(
              'tr',
              {},
              el('td', { class: 'mono text-danger', text: formatDuration(sq.duration_ms) }),
              el('td', {}, el('code', { class: 'mono', text: fmt(sq.sql) })),
              el('td', { style: 'font-size: var(--font-xs);', text: formatDateTime(sq.ts) })
            )
          )
        );
      }
    }

    // PostgreSQL Native
    const nat = db.pgNative || {};
    setText('#pg-native-conns', fmt(nat.activeConnections));
    setText('#pg-native-hit-ratio', fmt(nat.cacheHitRatioPct, { digits: 1, suffix: '%' }));
    setText('#pg-native-commits', formatNumber(nat.transactionsCommitted));
    setText('#pg-native-rollbacks', formatNumber(nat.transactionsRolledBack));
    setText('#pg-native-blks-read', formatNumber(nat.blocksRead));
    setText('#pg-native-tup-returned', formatNumber(nat.tuplesReturned));
  }

  async _loadRecords() {
    const tbody = document.getElementById('table-records-body');
    const errSlot = document.getElementById('db-error-slot');
    const isCached = document.getElementById('crud-cache-toggle')?.checked || false;
    if (!tbody) return;

    clearError(errSlot);
    tbody.replaceChildren(
      el('tr', {}, el('td', { attrs: { colspan: 8 }, style: 'padding: var(--space-4);' }, el('div', { class: 'skeleton', style: 'height: 24px; width: 100%;' })))
    );

    try {
      const res = await api.getRecords(this.currentPage, 10, isCached);
      const items = res.data?.items || [];
      const total = res.data?.total ?? null;
      const limit = res.data?.limit ?? 10;

      setText('#records-page-info', total === null ? `Page ${this.currentPage}` : `Page ${this.currentPage} of ${Math.max(1, Math.ceil(total / limit))} (${formatNumber(total)} total rows)`);

      const btnPrev = document.getElementById('btn-rec-prev');
      const btnNext = document.getElementById('btn-rec-next');
      if (btnPrev) btnPrev.disabled = this.currentPage <= 1;
      if (btnNext) btnNext.disabled = total !== null && (this.currentPage * limit >= total);

      if (items.length === 0) {
        tbody.replaceChildren(
          el('tr', {}, el('td', { attrs: { colspan: 8 }, style: 'text-align: center; color: var(--text-muted); padding: var(--space-6);', text: 'No records found.' }))
        );
        return;
      }

      tbody.replaceChildren();
      items.forEach(rec => {
        const btnEdit = el('button', {
          class: 'btn btn-secondary btn-sm',
          text: 'Edit',
          style: 'margin-right: 6px;',
          onClick: async () => {
            const nextVal = prompt(`Update value for "${rec.name}" (#${rec.id}):`, String(rec.value ?? ''));
            if (nextVal === null) return;
            const parsed = parseFloat(nextVal);
            if (Number.isNaN(parsed)) {
              showToast('Please enter a valid numeric value', 'warning');
              return;
            }
            try {
              await api.updateRecord(rec.id, { value: parsed });
              showToast(`Record #${rec.id} updated`, 'success');
              this._loadRecords();
            } catch (err) {
              showToast(`Update failed: ${err.message}`, 'danger');
            }
          }
        });

        const btnDel = el('button', {
          class: 'btn btn-outline btn-sm btn-delete-rec',
          text: 'Delete',
          dataset: { id: rec.id }
        });
        btnDel.addEventListener('click', async () => {
          if (confirm(`Delete record #${rec.id}?`)) {
            try {
              await api.deleteRecord(rec.id);
              showToast(`Record #${rec.id} deleted`, 'info');
              this._loadRecords();
            } catch (err) {
              showToast(`Delete failed: ${err.message}`, 'danger');
            }
          }
        });

        const tr = el('tr', {},
          el('td', {}, el('code', { class: 'mono text-cyan', text: `#${fmt(rec.id)}` })),
          el('td', {}, el('strong', { text: fmt(rec.name) })),
          el('td', {
            style: 'max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;',
            text: fmt(rec.description)
          }),
          el('td', {}, el('span', { class: 'badge badge-instance-unknown', text: fmt(rec.category) })),
          el('td', { class: 'mono', text: fmt(rec.value) }),
          el('td', {}, el('span', { class: 'badge badge-instance-a', text: fmt(rec.source) })),
          el('td', { style: 'font-size: var(--font-xs);', text: formatDateTime(rec.created_at) }),
          el('td', {}, btnEdit, btnDel)
        );
        tbody.appendChild(tr);
      });
    } catch (err) {
      tbody.replaceChildren();
      showError(errSlot, err.message || 'Failed to load test records.', () => this._loadRecords());
    }
  }
}
