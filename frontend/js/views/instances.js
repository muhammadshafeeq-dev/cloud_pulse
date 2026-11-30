/**
 * CloudPulse Backend Instances View (Section D)
 * Instance Identity, CPU/Heartbeat Telemetry, Failure Demo & Load Distribution Chart
 */

import { state } from '../state.js';
import { api } from '../api.js';
import { charts } from '../charts.js';
import { formatNumber, formatDuration, formatDateTime, setText, showToast } from '../utils.js';

export class InstancesView {
  constructor() {
    this.container = document.getElementById('view-instances');
    this.unsubscribe = null;
    this.distChart = null;
    this.failoverCountdownTimer = null;
  }

  mount() {
    this._render();
    this._setupListeners();
    this._initChart();
    this._subscribeState();
    this._refreshInstances();
  }

  unmount() {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    if (this.failoverCountdownTimer) {
      clearInterval(this.failoverCountdownTimer);
      this.failoverCountdownTimer = null;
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
          <p class="section-subtitle">Real targets receiving distributed traffic via Nginx upstream or AWS ALB</p>
        </div>
        <div style="display: flex; gap: var(--space-3);">
          <button id="btn-trigger-failover" class="btn btn-danger">
            <span>🔥 Simulate Target Failure (503)</span>
          </button>
        </div>
      </div>

      <!-- Active Failure Demo Alert (Shown when health-toggle is active) -->
      <div id="failover-active-alert" class="callout callout-danger hidden" style="border-left-width: 6px;">
        <div style="width: 100%;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <div style="display: flex; align-items: center; gap: var(--space-2);">
              <span class="status-indicator-dot offline"></span>
              <strong class="callout-title">Simulated Target Failure Active</strong>
              <span class="badge badge-status-5xx">503 Service Unavailable</span>
            </div>
            <button id="btn-restore-health" class="btn btn-secondary btn-sm">Restore Normal Health</button>
          </div>
          <p style="margin-top: 4px; font-size: var(--font-xs);">
            Target <code class="mono">backend-a</code> is deliberately returning HTTP 503 to health checks. Gateway/ALB will shift 100% of workload traffic to <code class="mono">backend-b</code>. Auto-reverts in: <strong id="failover-countdown" class="mono text-danger">120s</strong>.
          </p>
        </div>
      </div>

      <!-- Instance Identity & Telemetry Cards Grid -->
      <div class="grid-cols-2">
        <!-- Instance A Card -->
        <div class="card" style="border-top: 4px solid var(--instance-a);">
          <div class="card-header">
            <div style="display: flex; align-items: center; gap: var(--space-2);">
              <span class="status-indicator-dot online" id="dot-inst-a"></span>
              <span class="badge badge-instance-a" style="font-size: var(--font-sm);">backend-a</span>
              <span class="mono text-muted" style="font-size: var(--font-xs);">Port 8001</span>
            </div>
            <span id="badge-health-a" class="badge badge-status-2xx">HEALTHY</span>
          </div>

          <!-- Metadata Properties -->
          <div style="display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); font-size: var(--font-xs);">
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Hostname / Container:</span>
              <code id="inst-a-hostname" class="mono text-primary">cloudpulse-app-a</code>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">EC2 Instance ID (IMDSv2):</span>
              <code id="inst-a-ec2" class="mono text-cyan">i-0a817b3c (or local)</code>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Process Uptime:</span>
              <span id="inst-a-uptime" class="mono">--</span>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">CPU Utilization (psutil):</span>
              <span id="inst-a-cpu" class="mono text-cyan">0.0%</span>
            </div>
          </div>

          <div style="font-size: 10px; color: var(--text-muted); margin-top: 6px;">
            *Container-reported CPU may reflect overall host CPU.
          </div>

          <div class="grid-cols-2" style="margin-top: var(--space-4); margin-bottom: 0;">
            <div class="card" style="padding: var(--space-2); background: var(--bg-surface-elevated);">
              <span class="card-label">Requests Served</span>
              <div id="inst-a-requests" class="card-value" style="font-size: var(--font-xl);">0</div>
            </div>
            <div class="card" style="padding: var(--space-2); background: var(--bg-surface-elevated);">
              <span class="card-label">Avg Response</span>
              <div id="inst-a-latency" class="card-value" style="font-size: var(--font-xl);">0 ms</div>
            </div>
          </div>
        </div>

        <!-- Instance B Card -->
        <div class="card" style="border-top: 4px solid var(--instance-b);">
          <div class="card-header">
            <div style="display: flex; align-items: center; gap: var(--space-2);">
              <span class="status-indicator-dot online" id="dot-inst-b"></span>
              <span class="badge badge-instance-b" style="font-size: var(--font-sm);">backend-b</span>
              <span class="mono text-muted" style="font-size: var(--font-xs);">Port 8002</span>
            </div>
            <span id="badge-health-b" class="badge badge-status-2xx">HEALTHY</span>
          </div>

          <!-- Metadata Properties -->
          <div style="display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); font-size: var(--font-xs);">
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Hostname / Container:</span>
              <code id="inst-b-hostname" class="mono text-primary">cloudpulse-app-b</code>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">EC2 Instance ID (IMDSv2):</span>
              <code id="inst-b-ec2" class="mono text-purple">i-0a817b3c (or local)</code>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">Process Uptime:</span>
              <span id="inst-b-uptime" class="mono">--</span>
            </div>
            <div style="display: flex; justify-content: space-between;">
              <span class="text-secondary">CPU Utilization (psutil):</span>
              <span id="inst-b-cpu" class="mono text-cyan">0.0%</span>
            </div>
          </div>

          <div style="font-size: 10px; color: var(--text-muted); margin-top: 6px;">
            *Container-reported CPU may reflect overall host CPU.
          </div>

          <div class="grid-cols-2" style="margin-top: var(--space-4); margin-bottom: 0;">
            <div class="card" style="padding: var(--space-2); background: var(--bg-surface-elevated);">
              <span class="card-label">Requests Served</span>
              <div id="inst-b-requests" class="card-value" style="font-size: var(--font-xl);">0</div>
            </div>
            <div class="card" style="padding: var(--space-2); background: var(--bg-surface-elevated);">
              <span class="card-label">Avg Response</span>
              <div id="inst-b-latency" class="card-value" style="font-size: var(--font-xl);">0 ms</div>
            </div>
          </div>
        </div>
      </div>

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
                <strong class="callout-title">How Load Distribution Works</strong>
                <p style="font-size: var(--font-xs); margin-top: 4px;">
                  Every incoming request hits the Gateway / ALB. The load balancer alternates requests across ports 8001 and 8002. Each backend sets the <code class="mono">X-Instance-ID</code> HTTP response header. When you trigger the health toggle failure, the gateway detects the 503 and directs 100% of traffic to the healthy instance.
                </p>
              </div>
            </div>
            <div style="display: flex; justify-content: space-between; font-size: var(--font-sm);">
              <span>Instance A Share: <strong id="dist-pct-a" class="mono text-blue">50.0%</strong></span>
              <span>Instance B Share: <strong id="dist-pct-b" class="mono text-purple">50.0%</strong></span>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  _setupListeners() {
    const btnFailover = document.getElementById('btn-trigger-failover');
    const btnRestore = document.getElementById('btn-restore-health');

    if (btnFailover) {
      btnFailover.addEventListener('click', async () => {
        try {
          await api.toggleHealthFailure(120);
          showToast('Triggered health failure on backend-a! Target now returning 503.', 'danger');
          this._startFailoverAlert(120);
        } catch (err) {
          showToast(`Health toggle failed: ${err.message}`, 'danger');
        }
      });
    }

    if (btnRestore) {
      btnRestore.addEventListener('click', async () => {
        try {
          await api.toggleHealthFailure(0); // 0 reverts immediately
          showToast('Health check restored on backend-a.', 'success');
          this._clearFailoverAlert();
        } catch (err) {
          showToast(`Restore failed: ${err.message}`, 'danger');
        }
      });
    }
  }

  _initChart() {
    this.distChart = charts.createInstanceDistributionChart('chart-instances-distribution');
  }

  _subscribeState() {
    this.unsubscribe = state.subscribe('instances', (insts) => {
      this._updateUI(insts);
    });
  }

  _startFailoverAlert(seconds) {
    const alert = document.getElementById('failover-active-alert');
    if (alert) alert.classList.remove('hidden');

    let rem = seconds;
    setText('#failover-countdown', `${rem}s`);

    if (this.failoverCountdownTimer) clearInterval(this.failoverCountdownTimer);
    this.failoverCountdownTimer = setInterval(() => {
      rem--;
      setText('#failover-countdown', `${rem}s`);
      if (rem <= 0) {
        this._clearFailoverAlert();
      }
    }, 1000);
  }

  _clearFailoverAlert() {
    if (this.failoverCountdownTimer) {
      clearInterval(this.failoverCountdownTimer);
      this.failoverCountdownTimer = null;
    }
    const alert = document.getElementById('failover-active-alert');
    if (alert) alert.classList.add('hidden');
  }

  _updateUI(instances) {
    if (!instances) return;

    let instA = null;
    let instB = null;

    if (Array.isArray(instances)) {
      instA = instances.find(i => String(i.id).toLowerCase().includes('backend-a'));
      instB = instances.find(i => String(i.id).toLowerCase().includes('backend-b'));
    } else if (typeof instances === 'object') {
      instA = instances['backend-a'];
      instB = instances['backend-b'];
    }

    // Default mock info if instances not registered yet
    if (instA) {
      setText('#inst-a-hostname', instA.hostname || 'cloudpulse-app-a');
      setText('#inst-a-ec2', instA.ec2_instance_id || 'i-0a817b3c (Docker)');
      setText('#inst-a-uptime', formatDuration((instA.uptime_s || 0) * 1000));
      setText('#inst-a-cpu', `${(instA.cpu_percent || 0).toFixed(1)}%`);
      setText('#inst-a-requests', formatNumber(instA.requests_count || 0));
      setText('#inst-a-latency', formatDuration(instA.avg_latency_ms || 0));

      const isAHealthy = instA.status !== 'unhealthy' && instA.status !== 'offline';
      setText('#badge-health-a', isAHealthy ? 'HEALTHY' : 'UNHEALTHY (503)');
      const badgeA = document.getElementById('badge-health-a');
      if (badgeA) badgeA.className = isAHealthy ? 'badge badge-status-2xx' : 'badge badge-status-5xx';
    }

    if (instB) {
      setText('#inst-b-hostname', instB.hostname || 'cloudpulse-app-b');
      setText('#inst-b-ec2', instB.ec2_instance_id || 'i-0a817b3c (Docker)');
      setText('#inst-b-uptime', formatDuration((instB.uptime_s || 0) * 1000));
      setText('#inst-b-cpu', `${(instB.cpu_percent || 0).toFixed(1)}%`);
      setText('#inst-b-requests', formatNumber(instB.requests_count || 0));
      setText('#inst-b-latency', formatDuration(instB.avg_latency_ms || 0));

      const isBHealthy = instB.status !== 'unhealthy' && instB.status !== 'offline';
      setText('#badge-health-b', isBHealthy ? 'HEALTHY' : 'UNHEALTHY (503)');
      const badgeB = document.getElementById('badge-health-b');
      if (badgeB) badgeB.className = isBHealthy ? 'badge badge-status-2xx' : 'badge badge-status-5xx';
    }

    // Update distribution chart
    const reqA = instA ? (instA.requests_count || 1) : 1;
    const reqB = instB ? (instB.requests_count || 1) : 1;
    const total = reqA + reqB;
    const pctA = ((reqA / total) * 100).toFixed(1);
    const pctB = ((reqB / total) * 100).toFixed(1);

    setText('#dist-pct-a', `${pctA}%`);
    setText('#dist-pct-b', `${pctB}%`);

    if (this.distChart) {
      this.distChart.data.datasets[0].data = [reqA, reqB];
      this.distChart.update('none');
    }
  }

  async _refreshInstances() {
    try {
      const { data } = await api.getInstances();
      if (data && data.instances) {
        state.set('instances', data.instances);
      }
    } catch (_) {}
  }
}
