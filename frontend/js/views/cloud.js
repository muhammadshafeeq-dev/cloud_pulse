/**
 * CloudPulse Cloud View (Section H - AWS Integration)
 * AWS CloudWatch Summary, ALB Target Health & Graceful Local Offline State
 */

import { state } from '../state.js';
import { api } from '../api.js';
import { formatNumber, formatDuration, formatBytes, setText, showToast, el, fmt, showError, clearError } from '../utils.js';

export class CloudView {
  constructor() {
    this.container = document.getElementById('view-cloud');
    this.unsubscribe = null;
  }

  mount() {
    this._render();
    this._setupListeners();
    this._subscribeState();
    this.paint();
    this._checkAwsStatus();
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
            <span class="brand-icon">☁️</span>
            AWS CloudWatch & Infrastructure Metrics
          </h1>
          <p class="section-subtitle">Hypervisor & Load Balancer telemetry via Boto3 with EC2 IAM Instance Roles</p>
        </div>
        <div>
          <button id="btn-refresh-cw" class="btn btn-secondary btn-sm">↻ Query CloudWatch</button>
        </div>
      </div>

      <!-- Educational Distinction Callout (Section 9 Requirement) -->
      <div class="callout callout-info">
        <div>
          <strong class="callout-title">AWS CloudWatch vs Application (FastAPI) Telemetry: Why They Differ</strong>
          <p style="font-size: var(--font-xs); margin-top: 4px;">
            <strong>CloudWatch Metrics</strong> are collected from AWS hypervisors and ALB logs, usually at 1-minute or 5-minute sampling intervals, and can lag by several minutes.<br/>
            <strong>FastAPI Metrics</strong> are collected directly in the application runtime and stream instantaneously over Redis Pub/Sub. Always inspect <code class="mono">DescribeTargetHealth</code> for instantaneous ALB failover verification.
          </p>
        </div>
      </div>

      <!-- State A: Local Simulation / Unavailable Outside AWS -->
      <div id="cloud-offline-state" class="card empty-state">
        <div class="empty-state-icon">📡</div>
        <div class="empty-state-title">CloudWatch telemetry unavailable outside AWS</div>
        <div class="empty-state-desc">
          No AWS data is available here. CloudWatch metrics and ALB target health appear only when the backend runs on AWS EC2 with the attached IAM Role and reports them.
        </div>
      </div>

      <!-- State B: Active AWS CloudWatch Panel (Hidden by default locally) -->
      <div id="cloud-active-panel" class="hidden">
        <!-- ALB Target Health Group -->
        <div class="card" style="margin-bottom: var(--space-6); border-top: 4px solid var(--accent-cyan);">
          <div class="card-header">
            <div>
              <span class="card-label">ALB Target Group Health</span>
              <h3 style="font-size: var(--font-base); margin-top: 2px;">elbv2:DescribeTargetHealth (Immediate Status)</h3>
            </div>
            <span id="cw-targets-badge" class="badge badge-instance-unknown">-</span>
          </div>

          <div class="table-responsive">
            <table class="table">
              <thead>
                <tr>
                  <th>Target Instance</th>
                  <th>Port</th>
                  <th>Health Status</th>
                  <th>Health Check Path</th>
                  <th>Reason / Details</th>
                </tr>
              </thead>
              <tbody id="cw-targets-body">
                <tr><td colspan="5" class="text-muted" style="text-align: center;">-</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <!-- CloudWatch Metrics Grid -->
        <div class="grid-cols-4">
          <!-- EC2 CPU -->
          <div class="card">
            <div class="card-header">
              <span class="card-label">EC2 CPU Utilization</span>
              <span class="badge badge-instance-unknown">AWS/EC2</span>
            </div>
            <div id="cw-cpu" class="card-value">-</div>
            <div class="card-subtext">5-min CloudWatch metric</div>
          </div>

          <!-- ALB Request Count -->
          <div class="card">
            <div class="card-header">
              <span class="card-label">ALB RequestCount</span>
              <span class="badge badge-instance-unknown">AWS/ALB</span>
            </div>
            <div id="cw-reqs" class="card-value">-</div>
            <div class="card-subtext">Sum over 5-min period</div>
          </div>

          <!-- Target Response Time -->
          <div class="card">
            <div class="card-header">
              <span class="card-label">TargetResponseTime</span>
              <span class="badge badge-instance-unknown">AWS/ALB</span>
            </div>
            <div id="cw-target-time" class="card-value">-</div>
            <div class="card-subtext">ALB average target latency</div>
          </div>

          <!-- Network In / Out -->
          <div class="card">
            <div class="card-header">
              <span class="card-label">Network Out</span>
              <span class="badge badge-instance-unknown">AWS/EC2</span>
            </div>
            <div id="cw-network-out" class="card-value">-</div>
            <div class="card-subtext">Outbound egress bytes</div>
          </div>
        </div>
      </div>
    `;
  }

  _setupListeners() {
    const btnRefresh = document.getElementById('btn-refresh-cw');

    if (btnRefresh) {
      btnRefresh.addEventListener('click', () => {
        this._checkAwsStatus();
      });
    }
  }

  _subscribeState() {
    this.unsubscribe = state.subscribe('cloudwatch', () => this.paint());
  }

  paint() {
    this._applyState(state.get('cloudwatch'));
  }

  /**
   * Show the AWS panel only when the backend reported real AWS data.
   * Otherwise the "unavailable outside AWS" empty state stays visible.
   */
  _applyState(cw) {
    const available = Boolean(cw && cw.isAwsAvailable);
    document.getElementById('cloud-offline-state')?.classList.toggle('hidden', available);
    document.getElementById('cloud-active-panel')?.classList.toggle('hidden', !available);
    if (!available) return;

    const sm = cw.summary || {};
    setText('#cw-cpu', fmt(sm.cpu_utilization, { digits: 1, suffix: '%' }));
    setText('#cw-reqs', formatNumber(sm.request_count));
    setText('#cw-target-time', sm.target_response_time_s == null ? '-' : `${Number(sm.target_response_time_s).toFixed(3)}s`);
    setText('#cw-network-out', formatBytes(sm.network_out_bytes));

    const targets = Array.isArray(cw.targetHealth) ? cw.targetHealth : [];
    setText('#cw-targets-badge', targets.length ? `${targets.length} Target${targets.length === 1 ? '' : 's'}` : '-');
    const body = document.getElementById('cw-targets-body');
    if (!body) return;
    body.replaceChildren();
    if (targets.length === 0) {
      body.appendChild(el('tr', {}, el('td', { class: 'text-muted', style: 'text-align: center;', text: '-', attrs: { colspan: 5 } })));
      return;
    }
    targets.forEach((t) => {
      const health = String(t.state ?? t.health ?? t.status ?? '').toLowerCase();
      const cls = health === 'healthy' ? 'badge-status-2xx' : health ? 'badge-status-5xx' : 'badge-instance-unknown';
      body.appendChild(el('tr', {},
        el('td', {}, el('code', { class: 'mono text-cyan', text: fmt(t.instance_id ?? t.id) })),
        el('td', { class: 'mono', text: fmt(t.port) }),
        el('td', {}, el('span', { class: `badge ${cls}`, text: fmt(health ? health.toUpperCase() : null) })),
        el('td', {}, el('code', { class: 'mono', text: fmt(t.health_check_path ?? t.path) })),
        el('td', { class: 'text-secondary', text: fmt(t.reason ?? t.description) })
      ));
    });
  }

  async _checkAwsStatus() {
    const offline = document.getElementById('cloud-offline-state');
    try {
      const res = await api.getCloudWatchSummary();
      if (res && res.data && res.data.is_aws) {
        state.update('cloudwatch', {
          isAwsAvailable: true,
          summary: res.data.summary,
          targetHealth: res.data.targets
        });
      } else {
        state.update('cloudwatch', { isAwsAvailable: false, summary: null, targetHealth: [] });
      }
    } catch (err) {
      if (offline) {
        const desc = offline.querySelector('.empty-state-desc');
        if (desc) desc.textContent = `Unable to query /api/cloudwatch/summary: ${err.message}`;
      }
    }
  }
}
