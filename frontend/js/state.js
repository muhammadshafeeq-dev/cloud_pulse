/**
 * CloudPulse Global Reactive State Management
 * Pure Vanilla JavaScript ES Module (Event Emitter Pattern)
 */

class StateStore {
  constructor() {
    this.state = {
      theme: localStorage.getItem('cp_theme') || 'dark',
      token: sessionStorage.getItem('cp_token') || '',
      isAuthenticated: Boolean(sessionStorage.getItem('cp_token')),
      isDemoMode: false,
      wsConnected: false,
      activeTab: window.location.hash.replace('#', '') || 'overview',

      // Overview / Cluster KPIs
      cluster: {
        totalRequests: 0,
        successRequests: 0,
        failedRequests: 0,
        rps: 0,
        avgLatencyMs: 0,
        minLatencyMs: 0,
        maxLatencyMs: 0,
        p95LatencyMs: 0,
        activeBackendsCount: 0,
        totalBackendsCount: 2,
        dbStatus: 'healthy',
        dbLatencyMs: 0,
        redisStatus: 'healthy',
        redisLatencyMs: 0,
        activeLoadTest: null
      },

      // Backend Instances
      instances: {},

      // Live Request Logs (bounded to max 100 in memory)
      requests: {
        items: [],
        totalSampled: 0,
        totalGlobal: 0,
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
          totalQueries: 0,
          successCount: 0,
          failureCount: 0,
          avgDurationMs: 0,
          slowQueriesCount: 0,
          operations: { select: 0, insert: 0, update: 0, delete: 0 },
          slowQueriesList: []
        },
        pgNative: {
          activeConnections: 0,
          transactionsCommitted: 0,
          transactionsRolledBack: 0,
          blocksHit: 0,
          blocksRead: 0,
          cacheHitRatioPct: 99.8,
          tuplesReturned: 0
        }
      },

      // Redis Cache Telemetry
      cache: {
        appMetrics: {
          hits: 0,
          misses: 0,
          bypasses: 0,
          hitRatioPct: 0,
          avgResponseTimeMs: 0,
          cachedKeysCount: 0
        },
        redisNative: {
          version: '7.2',
          usedMemoryHuman: '14.2M',
          peakMemoryHuman: '18.5M',
          connectedClients: 2,
          totalKeyspaceHits: 0,
          totalKeyspaceMisses: 0,
          evictedKeys: 0
        }
      },

      // Load Testing
      loadtest: {
        currentRun: null,
        history: [],
        comparisonGroup: null,
        allowlist: [
          '/api/health',
          '/api/data',
          '/api/data/cached',
          '/api/data/uncached',
          '/api/test-records'
        ]
      },

      // AWS CloudWatch (unavailable locally, populated on AWS)
      cloudwatch: {
        isAwsAvailable: false,
        summary: null,
        targetHealth: []
      }
    };

    this.subscribers = new Map();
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
   * Set authentication token
   */
  setToken(token) {
    if (token) {
      sessionStorage.setItem('cp_token', token);
      this.state.token = token;
      this.state.isAuthenticated = true;
    } else {
      sessionStorage.removeItem('cp_token');
      this.state.token = '';
      this.state.isAuthenticated = false;
    }
    this._notify('auth', { token: this.state.token, isAuthenticated: this.state.isAuthenticated });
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
