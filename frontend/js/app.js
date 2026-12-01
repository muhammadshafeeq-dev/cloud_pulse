/**
 * CloudPulse Main Application Orchestrator
 * Pure Vanilla JavaScript ES Module (Hash Router, Topbar Controls & View Lifecycle)
 */

import { state } from './state.js';
import { ws } from './ws.js';
import { api } from './api.js';
import { charts } from './charts.js';
import { showToast, el, fmt, getBackendCounts } from './utils.js';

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

  async init() {
    // Demo data (if requested) must be in place BEFORE the first view mounts.
    if (state.get('isDemoMode')) {
      await this._enableDemo();
    }
    this._initTheme();
    this._initAuth();
    this._initTopBar();
    this._initRouter();
    if (!state.get('isDemoMode')) {
      this._connectWebSocket();
    }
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

    // The badge always mirrors state.isAuthenticated (also after a 401 clears the token).
    const updateAuthBadge = () => {
      const isAuthed = state.get('isAuthenticated');
      if (badgeAuth) {
        badgeAuth.textContent = isAuthed ? 'Authenticated' : 'Public Mode';
        badgeAuth.className = isAuthed ? 'badge badge-status-2xx' : 'badge badge-instance-unknown';
      }
    };

    updateAuthBadge();
    state.subscribe('auth', updateAuthBadge);

    let lastOpener = null;

    const getFocusable = () =>
      modal ? Array.from(modal.querySelectorAll('button, input, [href], select, textarea, [tabindex]:not([tabindex="-1"])')).filter((el) => !el.disabled) : [];

    const openModal = () => {
      lastOpener = document.activeElement;
      inputToken.value = state.get('token');
      modal?.classList.add('open');
      setTimeout(() => inputToken?.focus(), 20);
    };

    const closeModal = () => {
      modal?.classList.remove('open');
      if (lastOpener && typeof lastOpener.focus === 'function') {
        lastOpener.focus();
        lastOpener = null;
      }
    };

    if (btnOpen) btnOpen.addEventListener('click', openModal);
    if (btnClose) btnClose.addEventListener('click', closeModal);

    // Escape closes modal; Tab traps focus inside modal while open
    document.addEventListener('keydown', (e) => {
      if (!modal || !modal.classList.contains('open')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeModal();
        return;
      }
      if (e.key === 'Tab') {
        const focusables = getFocusable();
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    });

    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const tokenVal = inputToken.value.trim();
        // setToken notifies ws.js, which authenticates the open socket or reconnects.
        state.setToken(tokenVal);
        closeModal();
        showToast(tokenVal ? 'Access token saved in session' : 'Access token cleared', 'info');
        if (tokenVal) this._refetchActiveView();
      });
    }

    // Raised once per auth cycle by api.js / ws.js
    window.addEventListener('cp-auth-required', () => {
      openModal();
    });
  }

  /**
   * Re-run the active view's mount() so it fetches again with the new token.
   * Why: every view already loads its data in mount(); this avoids a refresh API per view.
   */
  _refetchActiveView() {
    const key = this.activeViewKey;
    if (!key || !this.views[key]) return;
    this.views[key].unmount();
    this.views[key].mount();
  }

  /**
   * ?demo=1 only: install canned API answers + simulated state, and show a permanent banner.
   * Leaving demo reloads the page without the parameter, so nothing simulated survives.
   */
  async _enableDemo() {
    try {
      const mod = await import('../dev/mock-api.js');
      mod.installDemoApi(api);
      mod.populateDemoState(state);
    } catch (err) {
      console.warn('Demo files could not be loaded:', err);
      state.set('isDemoMode', false);
      showToast('Demo data is not available in this build.', 'warning');
      return;
    }

    const exitDemo = () => {
      const url = new URL(window.location.href);
      url.searchParams.delete('demo');
      window.location.replace(url.toString());
    };

    const banner = el('div', {
      class: 'callout callout-warning',
      attrs: { id: 'demo-banner', role: 'status' },
      style: 'position: fixed; left: 16px; bottom: 16px; z-index: 10000; display: flex; align-items: center; gap: 12px; margin: 0; box-shadow: var(--shadow-lg);'
    },
      el('strong', { text: 'DEMO DATA' }),
      el('span', { text: 'Simulated values, not from a backend.' }),
      el('button', { class: 'btn btn-outline btn-sm', text: 'Exit demo', attrs: { id: 'btn-exit-demo', type: 'button' } })
    );
    banner.querySelector('#btn-exit-demo').addEventListener('click', exitDemo);
    document.body.appendChild(banner);
  }

  /**
   * Topbar mirrors real state only: WS connection, backend counts and data-tier status.
   * Anything not reported yet shows "-".
   */
  _initTopBar() {
    const statusLabel = (status) => {
      if (status === 'healthy' || status === 'ok') return 'OK';
      if (!status || status === 'unknown') return '-';
      return String(status).toUpperCase();
    };

    const render = () => {
      const s = state.state;

      // WebSocket pill
      const dot = document.getElementById('topbar-ws-dot');
      const text = document.getElementById('topbar-ws-text');
      if (dot && text) {
        let label;
        if (s.isDemoMode) label = 'Demo (no live socket)';
        else if (s.wsConnected) label = 'WS Connected';
        else if (!s.isAuthenticated) label = 'WS Offline (token required)';
        else label = 'WS Reconnecting...';
        dot.className = s.wsConnected ? 'status-indicator-dot online' : 'status-indicator-dot offline';
        text.textContent = label;
      }

      // Backends pill (from reported cluster counts or the instance heartbeat map)
      const backendsEl = document.getElementById('topbar-backends-text');
      if (backendsEl) {
        const counts = getBackendCounts(s);
        if (counts) {
          const ports = Object.values(s.instances || {})
            .map((i) => (i && i.port != null ? `:${i.port}` : null))
            .filter(Boolean);
          backendsEl.textContent = `${fmt(counts.active)} / ${fmt(counts.total)} Active` + (ports.length ? ` (${ports.join(', ')})` : '');
        } else {
          backendsEl.textContent = '-';
        }
      }

      // Data tier pill (PostgreSQL + Redis status as reported by the backend)
      const dataEl = document.getElementById('topbar-data-text');
      if (dataEl) {
        const db = s.cluster.dbStatus;
        const redis = s.cluster.redisStatus;
        dataEl.textContent = `PG ${statusLabel(db)} · Redis ${statusLabel(redis)}`;
        const bothOk = db === 'healthy' && redis === 'healthy';
        const anyBad = [db, redis].some((v) => v && v !== 'unknown' && v !== 'healthy');
        dataEl.className = 'mono ' + (anyBad ? 'text-danger' : bothOk ? 'text-success' : 'text-muted');
      }
    };

    state.subscribe('*', render);
    render();
  }

  _connectWebSocket() {
    ws.connect();
  }
}

// Instantiate and launch
document.addEventListener('DOMContentLoaded', () => {
  const app = new App();
  app.init();
});
