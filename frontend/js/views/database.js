/**
 * CloudPulse Database View (Section E)
 * Application SQL Instrumentation vs PostgreSQL Native Statistics & Interactive CRUD Demo
 */

import { state } from '../state.js';
import { api } from '../api.js';
import { formatNumber, formatDuration, formatDateTime, setText, showToast, createElement } from '../utils.js';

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
              <span class="card-label">Total Queries</span>
              <div id="db-app-total" class="card-value" style="font-size: var(--font-xl);">0</div>
            </div>
            <div class="card" style="padding: var(--space-2); background: var(--bg-surface-elevated);">
              <span class="card-label">Avg Execution</span>
              <div id="db-app-avg" class="card-value" style="font-size: var(--font-xl);">0.0 ms</div>
            </div>
          </div>

          <!-- Operations Breakdown -->
          <div style="display: flex; justify-content: space-between; font-size: var(--font-xs); padding: var(--space-2) 0; border-top: 1px solid var(--border-subtle);">
            <span>SELECTs: <strong id="db-app-selects" class="mono text-cyan">0</strong></span>
            <span>INSERTs: <strong id="db-app-inserts" class="mono text-success">0</strong></span>
            <span>UPDATEs: <strong id="db-app-updates" class="mono text-warning">0</strong></span>
            <span>DELETEs: <strong id="db-app-deletes" class="mono text-danger">0</strong></span>
          </div>

          <!-- Slow Queries Section -->
          <div style="margin-top: var(--space-3); border-top: 1px solid var(--border-subtle); padding-top: var(--space-3);">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
              <span class="form-label" style="margin: 0;">Slow Queries (&gt;200ms threshold):</span>
              <span id="db-app-slow-count" class="badge badge-status-2xx">0 detected</span>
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
                      No slow queries exceeded 200ms.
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
              <div id="pg-native-conns" class="card-value" style="font-size: var(--font-xl);">2</div>
              <div class="card-subtext">Pool capped at 10/backend</div>
            </div>
            <div class="card" style="padding: var(--space-2); background: var(--bg-surface-elevated);">
              <span class="card-label">Buffer Cache Hit Ratio</span>
              <div id="pg-native-hit-ratio" class="card-value text-success" style="font-size: var(--font-xl);">99.8%</div>
              <div class="card-subtext">RAM Buffer Hit Efficiency</div>
            </div>
          </div>

          <div style="display: flex; flex-direction: column; gap: var(--space-2); font-size: var(--font-xs); padding: var(--space-2) 0; border-top: 1px solid var(--border-subtle);">
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Transactions Committed (xact_commit):</span>
              <strong id="pg-native-commits" class="mono text-cyan">0</strong>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Transactions Rolled Back (xact_rollback):</span>
              <strong id="pg-native-rollbacks" class="mono text-danger">0</strong>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Disk Blocks Read (blks_read):</span>
              <strong id="pg-native-blks-read" class="mono">0</strong>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Tuples Returned (tup_returned):</span>
              <strong id="pg-native-tup-returned" class="mono text-cyan">0</strong>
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
    this.unsubscribe = state.subscribe('database', (db) => {
      this._updateUI(db);
    });
  }

  _updateUI(db) {
    if (!db) return;

    const app = db.appMetrics || {};
    setText('#db-app-total', formatNumber(app.totalQueries || 0));
    setText('#db-app-avg', formatDuration(app.avgDurationMs || 0));

    const ops = app.operations || {};
    setText('#db-app-selects', formatNumber(ops.select || 0));
    setText('#db-app-inserts', formatNumber(ops.insert || 0));
    setText('#db-app-updates', formatNumber(ops.update || 0));
    setText('#db-app-deletes', formatNumber(ops.delete || 0));

    const slowCount = app.slowQueriesCount || 0;
    setText('#db-app-slow-count', `${slowCount} detected`);

    // PostgreSQL Native
    const nat = db.pgNative || {};
    setText('#pg-native-conns', nat.activeConnections || 2);
    setText('#pg-native-hit-ratio', `${(nat.cacheHitRatioPct || 99.8).toFixed(1)}%`);
    setText('#pg-native-commits', formatNumber(nat.transactionsCommitted || 0));
    setText('#pg-native-rollbacks', formatNumber(nat.transactionsRolledBack || 0));
    setText('#pg-native-blks-read', formatNumber(nat.blocksRead || 0));
    setText('#pg-native-tup-returned', formatNumber(nat.tuplesReturned || 0));
  }

  async _loadRecords() {
    const tbody = document.getElementById('table-records-body');
    const isCached = document.getElementById('crud-cache-toggle')?.checked || false;
    if (!tbody) return;

    try {
      const res = await api.getRecords(this.currentPage, 10, isCached);
      const items = res.data?.items || [];
      const total = res.data?.total || 0;

      setText('#records-page-info', `Page ${this.currentPage} of ${Math.max(1, Math.ceil(total / 10))} (${formatNumber(total)} total rows)`);

      const btnPrev = document.getElementById('btn-rec-prev');
      if (btnPrev) btnPrev.disabled = this.currentPage <= 1;

      if (items.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="8" style="text-align: center; color: var(--text-muted); padding: var(--space-6);">
              No records found.
            </td>
          </tr>
        `;
        return;
      }

      tbody.innerHTML = '';
      items.forEach(rec => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><code class="mono text-cyan">#${rec.id}</code></td>
          <td><strong>${rec.name || ''}</strong></td>
          <td style="max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${rec.description || ''}</td>
          <td><span class="badge badge-instance-unknown">${rec.category || 'General'}</span></td>
          <td class="mono">${rec.value !== undefined ? rec.value : '--'}</td>
          <td><span class="badge badge-instance-a">${rec.source || 'seed'}</span></td>
          <td style="font-size: var(--font-xs);">${formatDateTime(rec.created_at)}</td>
          <td>
            <button class="btn btn-outline btn-sm btn-delete-rec" data-id="${rec.id}">Delete</button>
          </td>
        `;

        const btnDel = tr.querySelector('.btn-delete-rec');
        if (btnDel) {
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
        }

        tbody.appendChild(tr);
      });
    } catch (_) {}
  }
}
