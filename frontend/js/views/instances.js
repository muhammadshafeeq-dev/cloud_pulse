/**
 * CloudPulse Backend Instances View (Section D)
 * Dynamic instance cards from state.instances, server-driven status,
 * per-card failure demo, and dynamic load distribution chart.
 */

import { state } from '../state.js';
import { api } from '../api.js';
import { charts } from '../charts.js';
import {
  formatNumber,
  formatDuration,
  getInstanceMeta,
  showToast,
  el,
  fmt,
  showError,
  clearError,
} from '../utils.js';

const STATUS_BADGE = {
  healthy: { text: 'HEALTHY', cls: 'badge-status-2xx', dot: 'online' },
  unhealthy_forced: { text: 'UNHEALTHY (FORCED 503)', cls: 'badge-status-5xx', dot: 'offline' },
  unhealthy: { text: 'UNHEALTHY', cls: 'badge-status-5xx', dot: 'offline' },
  offline: { text: 'OFFLINE', cls: 'badge-status-5xx', dot: 'offline' },
  unknown: { text: 'UNKNOWN', cls: 'badge-instance-unknown', dot: 'degraded' },
};

function _formatAge(isoTs) {
  if (!isoTs) return '-';
  const parsed = Date.parse(isoTs);
  if (Number.isNaN(parsed)) return '-';
  const sec = Math.max(0, Math.round((Date.now() - parsed) / 1000));
  if (sec < 60) return `${sec}s ago`;
  return `${Math.floor(sec / 60)}m ${sec % 60}s ago`;
}

export class InstancesView {
  constructor() {
    this.container = document.getElementById('view-instances');
    this.unsubscribe = null;
    this.distChart = null;
  }

  mount() {
    this._render();
    this._setupListeners();
    this._initChart();
    this._subscribeState();
    this.paint();
    this._refreshInstances();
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
            <span class="brand-icon">🏢</span>
            Backend Instances & Load Balancing
          </h1>
          <p class="section-subtitle">Real targets registered in Redis heartbeats and served through Nginx or AWS ALB</p>
        </div>
        <div style="display: flex; gap: var(--space-3);">
          <button id="btn-refresh-instances" class="btn btn-secondary btn-sm">↻ Refresh</button>
        </div>
      </div>

      <!-- Dynamic Instance Identity & Telemetry Cards Grid -->
      <div id="instances-error-slot"></div>
      <div id="instances-cards-grid" class="grid-cols-2"></div>

      <!-- Load Balancing Distribution Analysis Chart -->
      <div class="card" style="margin-top: var(--space-6);">
        <div class="card-header">
          <div style="display: flex; align-items: center; gap: var(--space-3);">
            <span class="card-label">Traffic Distribution Across Targets</span>
            <span class="badge badge-instance-unknown">Round-Robin Verification</span>
          </div>
          <span class="card-subtext">Balanced distribution proves multi-target ALB / Nginx routing</span>
        </div>

        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-6); align-items: center;">
          <div class="chart-container" style="height: 240px;">
            <canvas id="chart-instances-distribution"></canvas>
          </div>
          <div style="display: flex; flex-direction: column; gap: var(--space-3);">
            <div class="callout callout-info" style="margin-bottom: 0;">
              <div>
                <strong class="callout-title">How Failover Differs Locally vs on AWS</strong>
                <p style="font-size: var(--font-xs); margin-top: 4px;">
                  Every response carries <code class="mono">X-Instance-ID</code>. Forced 503 failover on <code class="mono">/api/health</code> is demonstrated on the <strong>AWS ALB</strong>, which actively polls target health. Locally, open-source Nginx uses passive checks only and reacts when a backend container is stopped.
                </p>
              </div>
            </div>
            <div id="instances-dist-shares" style="display: flex; flex-wrap: wrap; gap: var(--space-4); font-size: var(--font-sm);"></div>
          </div>
        </div>
      </div>
    `;
  }

  _setupListeners() {
    const btnRefresh = document.getElementById('btn-refresh-instances');
    if (btnRefresh) {
      btnRefresh.addEventListener('click', () => this._refreshInstances());
    }
  }

  _initChart() {
    this.distChart = charts.createInstanceDistributionChart('chart-instances-distribution');
  }

  _subscribeState() {
    this.unsubscribe = state.subscribe('instances', () => {
      this.paint();
    });
  }

  paint() {
    const grid = document.getElementById('instances-cards-grid');
    const sharesEl = document.getElementById('instances-dist-shares');
    if (!grid) return;

    const instancesMap = state.get('instances') || {};
    const entries = Object.values(instancesMap);

    grid.innerHTML = '';
    if (entries.length === 0) {
      grid.appendChild(
        el(
          'div',
          { className: 'card empty-state', style: 'grid-column: 1 / -1;' },
          el('div', { className: 'empty-state-icon' }, '🏢'),
          el('div', { className: 'empty-state-title' }, 'No backend instances reported yet'),
          el(
            'div',
            { className: 'empty-state-desc' },
            'Waiting for backend heartbeats (cp:instance:*) or live WebSocket updates.'
          )
        )
      );
      if (sharesEl) sharesEl.textContent = '-';
      charts.updateInstanceDistributionChart('chart-instances-distribution', []);
      return;
    }

    entries.forEach((inst) => {
      grid.appendChild(this._buildInstanceCard(inst));
    });

    // Update distribution chart & share summary dynamically from state.instances
    const totalReqs = entries.reduce((sum, i) => sum + (i.requests_count ?? 0), 0);
    const chartEntries = entries.map((inst) => {
      const meta = getInstanceMeta(inst.id);
      return {
        label: meta.label,
        count: inst.requests_count ?? 0,
        color: meta.color,
      };
    });
    charts.updateInstanceDistributionChart('chart-instances-distribution', chartEntries);

    if (sharesEl) {
      sharesEl.innerHTML = '';
      entries.forEach((inst) => {
        const meta = getInstanceMeta(inst.id);
        const count = inst.requests_count ?? 0;
        const pct = totalReqs > 0 ? `${((count / totalReqs) * 100).toFixed(1)}%` : '-';
        sharesEl.appendChild(
          el(
            'span',
            null,
            `${meta.label}: `,
            el('strong', { className: 'mono', style: `color: ${meta.color};` }, pct)
          )
        );
      });
    }
  }

  _buildInstanceCard(inst) {
    const meta = getInstanceMeta(inst.id);
    const badgeInfo = STATUS_BADGE[inst.status] || STATUS_BADGE.unknown;
    const isForced = inst.status === 'unhealthy_forced' || inst.health_override === true;

    const metaRow = (label, valueText, valueClass = 'mono') =>
      el(
        'div',
        { style: 'display: flex; justify-content: space-between;' },
        el('span', { className: 'text-secondary' }, label),
        el('span', { className: valueClass }, valueText)
      );

    const actionBtn = isForced
      ? el(
          'button',
          {
            className: 'btn btn-secondary btn-sm',
            onClick: async () => {
              try {
                await api.toggleHealthFailure(inst.id, 0);
                showToast(`Restored health on ${inst.id}`, 'success');
                await this._refreshInstances();
              } catch (err) {
                showToast(`Restore failed: ${err.message}`, 'danger');
              }
            },
          },
          `Restore Health (${inst.remaining_s !== null && inst.remaining_s !== undefined ? `${inst.remaining_s}s left` : 'forced'})`
        )
      : el(
          'button',
          {
            className: 'btn btn-danger btn-sm',
            onClick: async () => {
              try {
                await api.toggleHealthFailure(inst.id, 120);
                showToast(`Triggered 503 failure demo on ${inst.id} (120s)`, 'warning');
                await this._refreshInstances();
              } catch (err) {
                showToast(`Health toggle failed: ${err.message}`, 'danger');
              }
            },
          },
          'Simulate 503 (120s)'
        );

    return el(
      'div',
      { className: 'card', style: `border-top: 4px solid ${meta.color};` },
      el(
        'div',
        { className: 'card-header' },
        el(
          'div',
          { style: 'display: flex; align-items: center; gap: var(--space-2);' },
          el('span', { className: `status-indicator-dot ${badgeInfo.dot}` }),
          el('span', { className: `badge ${meta.badgeClass}`, style: 'font-size: var(--font-sm);' }, inst.id),
          el(
            'span',
            { className: 'mono text-muted', style: 'font-size: var(--font-xs);' },
            inst.port !== null && inst.port !== undefined ? `:${inst.port}` : '-'
          )
        ),
        el('span', { className: `badge ${badgeInfo.cls}` }, badgeInfo.text)
      ),
      el(
        'div',
        { style: 'display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); font-size: var(--font-xs);' },
        metaRow('Hostname:', fmt(inst.hostname)),
        metaRow('Container ID:', fmt(inst.container_id)),
        metaRow('EC2 Instance ID:', fmt(inst.ec2_instance_id)),
        metaRow('Uptime:', fmt(inst.uptime_s, (s) => formatDuration(s * 1000))),
        metaRow('CPU (psutil):', fmt(inst.cpu_percent, (c) => `${c.toFixed(1)}%`), 'mono text-cyan'),
        metaRow('Last Heartbeat:', _formatAge(inst.last_heartbeat))
      ),
      el(
        'div',
        { style: 'font-size: 10px; color: var(--text-muted); margin-top: 6px;' },
        '*Container-reported CPU may reflect overall host CPU.'
      ),
      el(
        'div',
        { className: 'grid-cols-3', style: 'margin-top: var(--space-4); margin-bottom: 0;' },
        el(
          'div',
          { className: 'card', style: 'padding: var(--space-2); background: var(--bg-surface-elevated);' },
          el('span', { className: 'card-label' }, 'Requests'),
          el('div', { className: 'card-value', style: 'font-size: var(--font-lg);' }, fmt(inst.requests_count, formatNumber))
        ),
        el(
          'div',
          { className: 'card', style: 'padding: var(--space-2); background: var(--bg-surface-elevated);' },
          el('span', { className: 'card-label' }, 'RPS'),
          el('div', { className: 'card-value', style: 'font-size: var(--font-lg);' }, fmt(inst.rps, (r) => r.toFixed(1)))
        ),
        el(
          'div',
          { className: 'card', style: 'padding: var(--space-2); background: var(--bg-surface-elevated);' },
          el('span', { className: 'card-label' }, 'Avg Latency'),
          el('div', { className: 'card-value', style: 'font-size: var(--font-lg);' }, fmt(inst.avg_latency_ms, formatDuration))
        )
      ),
      el('div', { style: 'margin-top: var(--space-4); display: flex; justify-content: flex-end;' }, actionBtn)
    );
  }

  async _refreshInstances() {
    const errSlot = document.getElementById('instances-error-slot');
    clearError(errSlot);
    try {
      const { data } = await api.getInstances();
      if (data && data.instances) {
        state.set('instances', data.instances);
      }
    } catch (err) {
      showError(errSlot, err.message || 'Failed to load instances.', () => this._refreshInstances());
    }
  }
}
