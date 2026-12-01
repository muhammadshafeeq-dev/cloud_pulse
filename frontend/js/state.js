/**
 * CloudPulse Global Reactive State Management
 * Pure Vanilla JavaScript ES Module (Event Emitter Pattern)
 *
 * Rule: no invented values. Anything the backend has not reported yet is
 * null (numbers) or 'unknown' (statuses) and renders as "-" in the UI.
 */

/** Demo mode is opt-in per page load via ?demo=1 and is never persisted. */
function readDemoFlag() {
  try {
    return new URLSearchParams(window.location.search).get('demo') === '1';
  } catch (_) {
    return false;
  }
}

class StateStore {
  constructor() {
    this.state = {
      theme: localStorage.getItem('cp_theme') || 'dark',
      token: sessionStorage.getItem('cp_token') || '',
      isAuthenticated: Boolean(sessionStorage.getItem('cp_token')),
      // True after a 401 / WS 4401 until a new token is saved. Stops polling and retries.
      authRequired: false,
      isDemoMode: readDemoFlag(),
      wsConnected: false,
      activeTab: window.location.hash.replace('#', '') || 'overview',

      // Overview / Cluster KPIs
      cluster: {
        totalRequests: null,
        successRequests: null,
        failedRequests: null,
        rps: null,
        avgLatencyMs: null,
        minLatencyMs: null,
        maxLatencyMs: null,
        p95LatencyMs: null,
        activeBackendsCount: null,
        totalBackendsCount: null,
        dbStatus: 'unknown',
        dbLatencyMs: null,
        redisStatus: 'unknown',
        redisLatencyMs: null,
        activeLoadTest: null
      },

      // Backend Instances
      instances: {},

      // Live Request Logs (bounded to max 100 in memory)
      requests: {
        items: [],
        totalSampled: 0,
        totalGlobal: null,
        isPaused: false,
        filterStatus: 'all',
        filterInstance: 'all',
        searchQuery: '',
        page: 1,
        pageSize: 15
      },

      // Database Telemetry
      database: {
        appMetrics: {
          totalQueries: null,
          successCount: null,
          failureCount: null,
          avgDurationMs: null,
          slowQueriesCount: null,
          operations: { select: null, insert: null, update: null, delete: null },
          slowQueriesList: []
        },
        pgNative: {
          activeConnections: null,
          transactionsCommitted: null,
          transactionsRolledBack: null,
          blocksHit: null,
          blocksRead: null,
          cacheHitRatioPct: null,
          tuplesReturned: null
        }
      },

      // Redis Cache Telemetry
      cache: {
        appMetrics: {
          hits: null,
          misses: null,
          bypasses: null,
          hitRatioPct: null,
          avgResponseTimeMs: null,
          cachedKeysCount: null
        },
        redisNative: {
          version: null,
          usedMemoryHuman: null,
          peakMemoryHuman: null,
          connectedClients: null,
          totalKeyspaceHits: null,
          totalKeyspaceMisses: null,
          evictedKeys: null
        }
      },

      // Load Testing
      loadtest: {
        currentRun: null,
        history: [],
        comparisonGroup: null,
        config: null,
        selectedCompareIds: []
      },

      // AWS CloudWatch (unavailable locally, populated on AWS)
      cloudwatch: {
        isAwsAvailable: false,
        summary: null,
        targetHealth: []
      }
    };

    this.subscribers = new Map();
    this._dirtyKeys = new Set();
    this._rafId = null;
    this._lastFlushAt = 0;
  }

  _scheduleThrottledNotify(key) {
    this._dirtyKeys.add(key);
    if (this._rafId !== null) return;

    const tick = () => {
      const now = performance.now();
      if (now - this._lastFlushAt < 1000) {
        this._rafId = requestAnimationFrame(tick);
        return;
      }
      this._rafId = null;
      this._lastFlushAt = now;
      const keys = Array.from(this._dirtyKeys);
      this._dirtyKeys.clear();
      keys.forEach((k) => this._notify(k, this.state[k]));
      this._notify('*', this.state);
    };

    if (typeof requestAnimationFrame === 'function') {
      this._rafId = requestAnimationFrame(tick);
    } else {
      this._notify(key, this.state[key]);
      this._notify('*', this.state);
    }
  }

  /**
   * Subscribe to state changes on a specific key or '*' for all changes
   */
  subscribe(key, callback) {
    if (!this.subscribers.has(key)) {
      this.subscribers.set(key, new Set());
    }
    this.subscribers.get(key).add(callback);
    return () => this.subscribers.get(key).delete(callback);
  }

  /**
   * Set state property and notify subscribers
   */
  set(key, value) {
    this.state[key] = value;
    if (['cluster', 'instances', 'requests', 'database', 'cache'].includes(key)) {
      this._scheduleThrottledNotify(key);
      return;
    }
    this._notify(key, value);
    this._notify('*', this.state);
  }

  /**
   * Update nested state property cleanly
   */
  update(key, partialUpdate) {
    if (typeof this.state[key] === 'object' && this.state[key] !== null) {
      this.state[key] = { ...this.state[key], ...partialUpdate };
    } else {
      this.state[key] = partialUpdate;
    }
    if (['cluster', 'instances', 'requests', 'database', 'cache'].includes(key)) {
      this._scheduleThrottledNotify(key);
      return;
    }
    this._notify(key, this.state[key]);
    this._notify('*', this.state);
  }

  /**
   * Get current state property
   */
  get(key) {
    return this.state[key];
  }

  _notify(key, payload) {
    if (this.subscribers.has(key)) {
      this.subscribers.get(key).forEach(cb => {
        try {
          cb(payload);
        } catch (err) {
          console.error(`Error in state subscriber for ${key}:`, err);
        }
      });
    }
  }

  /**
   * Set authentication token. A non-empty token ends the "auth required" state.
   */
  setToken(token) {
    if (token) {
      sessionStorage.setItem('cp_token', token);
      this.state.token = token;
      this.state.isAuthenticated = true;
      this.state.authRequired = false;
    } else {
      sessionStorage.removeItem('cp_token');
      this.state.token = '';
      this.state.isAuthenticated = false;
    }
    this._notify('auth', { token: this.state.token, isAuthenticated: this.state.isAuthenticated });
    this._notify('*', this.state);
  }

  /**
   * Flag that authentication is required. Returns true only for the FIRST caller,
   * so toast + modal happen exactly once per auth cycle (no stacked toasts).
   */
  markAuthRequired() {
    if (this.state.authRequired) return false;
    this.state.authRequired = true;
    this._notify('authRequired', true);
    this._notify('*', this.state);
    return true;
  }

  /**
   * Toggle between Dark Navy and Light Theme
   */
  toggleTheme() {
    const next = this.state.theme === 'dark' ? 'light' : 'dark';
    this.state.theme = next;
    localStorage.setItem('cp_theme', next);
    document.documentElement.setAttribute('data-theme', next);
    this._notify('theme', next);
  }
}

export const state = new StateStore();
