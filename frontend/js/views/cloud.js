/**
 * CloudPulse Cloud View (Section H - AWS Integration)
 * AWS CloudWatch Summary, ALB Target Health & Graceful Local Offline State
 */

import { state } from '../state.js';
import { api } from '../api.js';
import { formatNumber, formatDuration, formatBytes, setText, showToast } from '../utils.js';

export class CloudView {
  constructor() {
    this.container = document.getElementById('view-cloud');
    this.unsubscribe = null;
  }

  mount() {
    this._render();
    this._setupListeners();
    this._subscribeState();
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
        <div class="empty-state-title">CloudWatch Telemetry Unavailable (Local Mode)</div>
        <div class="empty-state-desc">
          You are currently running CloudPulse in local Docker / Development mode. CloudWatch metrics and ALB target groups activate automatically when deployed on AWS EC2 instances with the attached IAM Role.
        </div>
        <div style="margin-top: var(--space-4); display: flex; gap: var(--space-3);">
          <button id="btn-simulate-aws" class="btn btn-primary btn-sm">
            <span>👁 Preview AWS CloudWatch Dashboard</span>
          </button>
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
            <span class="badge badge-status-2xx">tg-backend (2 Targets)</span>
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
              <tbody>
                <tr>
                  <td><code class="mono text-cyan">EC2-2 (App Tier)</code></td>
                  <td class="mono">8001 (backend-a)</td>
                  <td><span class="badge badge-status-2xx">HEALTHY</span></td>
                  <td><code class="mono">/api/health</code></td>
                  <td class="text-secondary">Target responded 200 OK within 5s</td>
                </tr>
                <tr>
                  <td><code class="mono text-purple">EC2-2 (App Tier)</code></td>
                  <td class="mono">8002 (backend-b)</td>
                  <td><span class="badge badge-status-2xx">HEALTHY</span></td>
                  <td><code class="mono">/api/health</code></td>
                  <td class="text-secondary">Target responded 200 OK within 5s</td>
                </tr>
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
            <div id="cw-cpu" class="card-value">18.4%</div>
            <div class="card-subtext">5-min CloudWatch metric</div>
          </div>

          <!-- ALB Request Count -->
          <div class="card">
            <div class="card-header">
              <span class="card-label">ALB RequestCount</span>
              <span class="badge badge-instance-unknown">AWS/ALB</span>
            </div>
            <div id="cw-reqs" class="card-value">28,140</div>
            <div class="card-subtext">Sum over 5-min period</div>
          </div>

          <!-- Target Response Time -->
          <div class="card">
            <div class="card-header">
              <span class="card-label">TargetResponseTime</span>
              <span class="badge badge-instance-unknown">AWS/ALB</span>
            </div>
            <div id="cw-target-time" class="card-value">0.024s</div>
            <div class="card-subtext">ALB average target latency</div>
          </div>

          <!-- Network In / Out -->
          <div class="card">
            <div class="card-header">
              <span class="card-label">Network Out</span>
              <span class="badge badge-instance-unknown">AWS/EC2</span>
            </div>
            <div id="cw-network-out" class="card-value">4.2 MB</div>
            <div class="card-subtext">Outbound egress bytes</div>
          </div>
        </div>
      </div>
    `;
  }

  _setupListeners() {
    const btnSimulate = document.getElementById('btn-simulate-aws');
    const btnRefresh = document.getElementById('btn-refresh-cw');

    if (btnSimulate) {
      btnSimulate.addEventListener('click', () => {
        document.getElementById('cloud-offline-state')?.classList.add('hidden');
        document.getElementById('cloud-active-panel')?.classList.remove('hidden');
        showToast('Displaying AWS CloudWatch preview metrics', 'info');
      });
    }

    if (btnRefresh) {
      btnRefresh.addEventListener('click', () => {
        this._checkAwsStatus();
      });
    }
  }

  _subscribeState() {
    this.unsubscribe = state.subscribe('cloudwatch', (cw) => {
      if (cw && cw.isAwsAvailable) {
        document.getElementById('cloud-offline-state')?.classList.add('hidden');
        document.getElementById('cloud-active-panel')?.classList.remove('hidden');
      }
    });
  }

  async _checkAwsStatus() {
    try {
      const res = await api.getCloudWatchSummary();
      if (res && res.data && res.data.is_aws) {
        state.update('cloudwatch', {
          isAwsAvailable: true,
          summary: res.data.summary,
          targetHealth: res.data.targets
        });
      }
    } catch (_) {}
  }
}
