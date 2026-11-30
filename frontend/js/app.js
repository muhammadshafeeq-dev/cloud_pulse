/**
 * CloudPulse Main Application Orchestrator
 * Pure Vanilla JavaScript ES Module (Hash Router, Topbar Controls & View Lifecycle)
 */

import { state } from './state.js';
import { ws } from './ws.js';
import { api } from './api.js';
import { charts } from './charts.js';
import { showToast, setText } from './utils.js';

// View Imports
import { OverviewView } from './views/overview.js';
import { LoadTestView } from './views/loadtest.js';
import { RequestsView } from './views/requests.js';
import { InstancesView } from './views/instances.js';
import { DatabaseView } from './views/database.js';
import { CacheView } from './views/cache.js';
import { AnalyticsView } from './views/analytics.js';
import { CloudView } from './views/cloud.js';

class App {
  constructor() {
    this.views = {
      overview: new OverviewView(),
      loadtest: new LoadTestView(),
      requests: new RequestsView(),
      instances: new InstancesView(),
      database: new DatabaseView(),
      cache: new CacheView(),
      analytics: new AnalyticsView(),
      cloud: new CloudView()
    };

    this.activeViewKey = null;
  }

  init() {
    this._initTheme();
    this._initRouter();
    this._initAuth();
    this._initDemoMode();
    this._initTopBar();
    this._connectWebSocket();
  }

  _initTheme() {
    const savedTheme = state.get('theme');
    document.documentElement.setAttribute('data-theme', savedTheme);

    const btnTheme = document.getElementById('btn-toggle-theme');
    if (btnTheme) {
      btnTheme.addEventListener('click', () => {
        state.toggleTheme();
        const nextTheme = state.get('theme');
        btnTheme.textContent = nextTheme === 'dark' ? '🌙 Dark' : '☀️ Light';
        charts.updateTheme();
      });
      btnTheme.textContent = savedTheme === 'dark' ? '🌙 Dark' : '☀️ Light';
    }
  }

  _initRouter() {
    window.addEventListener('hashchange', () => this._handleRouteChange());
    this._handleRouteChange();
  }

  _handleRouteChange() {
    const hash = window.location.hash.replace('#', '') || 'overview';
    const targetKey = this.views[hash] ? hash : 'overview';

    if (this.activeViewKey === targetKey) return;

    // Unmount previous view
    if (this.activeViewKey && this.views[this.activeViewKey]) {
      this.views[this.activeViewKey].unmount();
      const prevEl = document.getElementById(`view-${this.activeViewKey}`);
      if (prevEl) prevEl.classList.add('hidden');
    }

    // Mount next view
    this.activeViewKey = targetKey;
    const nextEl = document.getElementById(`view-${targetKey}`);
    if (nextEl) nextEl.classList.remove('hidden');
    this.views[targetKey].mount();

    // Update active nav link
    document.querySelectorAll('.nav-link').forEach(link => {
      const href = link.getAttribute('href');
      if (href === `#${targetKey}`) {
        link.classList.add('active');
      } else {
        link.classList.remove('active');
      }
    });

    state.set('activeTab', targetKey);
  }

  _initAuth() {
    const modal = document.getElementById('modal-token');
    const btnOpen = document.getElementById('btn-open-token-modal');
    const btnClose = document.getElementById('btn-close-token-modal');
    const form = document.getElementById('form-token');
    const inputToken = document.getElementById('input-access-token');
    const badgeAuth = document.getElementById('badge-auth-status');

    const updateAuthBadge = () => {
      const isAuthed = state.get('isAuthenticated');
      if (badgeAuth) {
        badgeAuth.textContent = isAuthed ? 'Authenticated' : 'Public Mode';
        badgeAuth.className = isAuthed ? 'badge badge-status-2xx' : 'badge badge-instance-unknown';
      }
    };

    updateAuthBadge();

    const openModal = () => {
      inputToken.value = state.get('token');
      modal?.classList.add('open');
    };

    const closeModal = () => {
      modal?.classList.remove('open');
    };

    if (btnOpen) btnOpen.addEventListener('click', openModal);
    if (btnClose) btnClose.addEventListener('click', closeModal);

    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const tokenVal = inputToken.value.trim();
        state.setToken(tokenVal);
        updateAuthBadge();
        closeModal();
        showToast(tokenVal ? 'Access token saved in session' : 'Access token cleared', 'info');
      });
    }

    // Listen for custom 401 events
    window.addEventListener('cp-auth-required', () => {
      openModal();
    });
  }

  _initDemoMode() {
    const btnDemo = document.getElementById('btn-toggle-demo');
    if (!btnDemo) return;

    btnDemo.addEventListener('click', () => {
      const isDemo = !state.get('isDemoMode');
      state.set('isDemoMode', isDemo);

      btnDemo.className = isDemo ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
      btnDemo.textContent = isDemo ? '🧪 Demo Mode: ON' : '🧪 Preview Demo';

      if (isDemo) {
        this._populateDemoData();
        showToast('Demo / Preview Mode enabled: Simulating real telemetry', 'info');
      } else {
        showToast('Demo Mode disabled: Live Backend connection required', 'info');
      }
    });
  }

  _initTopBar() {
    state.subscribe('wsConnected', (connected) => {
      const dot = document.getElementById('topbar-ws-dot');
      const text = document.getElementById('topbar-ws-text');
      if (dot && text) {
        dot.className = connected ? 'status-indicator-dot online' : 'status-indicator-dot offline';
        text.textContent = connected ? 'WS Connected' : 'WS Reconnecting...';
      }
    });
  }

  _connectWebSocket() {
    ws.connect();
  }

  _populateDemoData() {
    state.update('cluster', {
      totalRequests: 28185,
      successRequests: 28160,
      failedRequests: 25,
      rps: 166.6,
      avgLatencyMs: 18.6,
      minLatencyMs: 1.2,
      maxLatencyMs: 142.0,
      p95LatencyMs: 28.5,
      dbLatencyMs: 1.4,
      redisLatencyMs: 0.8
    });

    state.set('instances', {
      'backend-a': {
        id: 'backend-a',
        hostname: 'cloudpulse-app-a',
        container_id: 'c8f12a149',
        port: 8001,
        status: 'healthy',
        uptime_s: 7200,
        requests_count: 14205,
        avg_latency_ms: 18.2,
        rps: 84.5,
        cpu_percent: 24.1,
        last_heartbeat: new Date().toISOString()
      },
      'backend-b': {
        id: 'backend-b',
        hostname: 'cloudpulse-app-b',
        container_id: 'e499d07b2',
        port: 8002,
        status: 'healthy',
        uptime_s: 7200,
        requests_count: 13980,
        avg_latency_ms: 19.1,
        rps: 82.1,
        cpu_percent: 26.4,
        last_heartbeat: new Date().toISOString()
      }
    });

    state.update('cache', {
      appMetrics: {
        hits: 18450,
        misses: 450,
        bypasses: 9285,
        hitRatioPct: 97.6,
        avgResponseTimeMs: 1.8,
        cachedKeysCount: 14
      }
    });

    state.update('database', {
      appMetrics: {
        totalQueries: 9735,
        successCount: 9735,
        failureCount: 0,
        avgDurationMs: 1.9,
        slowQueriesCount: 2,
        operations: { select: 9285, insert: 350, update: 80, delete: 20 }
      }
    });

    // Populate recent request samples
    const mockSamples = [
      { request_id: 'd9a1f28b', timestamp: Date.now() - 500, instance_id: 'backend-a', method: 'GET', path: '/api/data/cached', status: 200, duration_ms: 1.8, cache_status: 'HIT', db_status: 'N/A' },
      { request_id: 'b7c3e41a', timestamp: Date.now() - 1200, instance_id: 'backend-b', method: 'GET', path: '/api/data', status: 200, duration_ms: 19.4, cache_status: 'BYPASS', db_status: 'OK' },
      { request_id: 'f21a8d0c', timestamp: Date.now() - 2100, instance_id: 'backend-a', method: 'GET', path: '/api/data/uncached', status: 200, duration_ms: 124.5, cache_status: 'MISS', db_status: 'SLOW' },
      { request_id: 'a05f3b79', timestamp: Date.now() - 3400, instance_id: 'backend-b', method: 'POST', path: '/api/test-records', status: 201, duration_ms: 8.2, cache_status: 'BYPASS', db_status: 'OK' },
      { request_id: '3c8e9b14', timestamp: Date.now() - 4200, instance_id: 'backend-a', method: 'GET', path: '/api/health', status: 200, duration_ms: 0.6, cache_status: 'BYPASS', db_status: 'N/A' }
    ];

    state.update('requests', {
      items: mockSamples,
      totalSampled: 5,
      totalGlobal: 28185
    });
  }
}

// Instantiate and launch
document.addEventListener('DOMContentLoaded', () => {
  const app = new App();
  app.init();
});
