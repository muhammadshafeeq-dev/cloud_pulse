/**
 * CloudPulse API Client (Fetch API wrapper)
 * Pure Vanilla JavaScript ES Module (Forbidden: Axios)
 */

import { state } from './state.js';
import { showToast, formatApiError } from './utils.js';
import {
  normalizeHealth, normalizeHealthReady, normalizeInstanceInfo, normalizeInstancesResponse,
  normalizeDatabaseHealth, normalizeCacheHealth, normalizeMetrics, normalizeMetricsRequests,
  normalizeMetricsInstances, normalizeMetricsDatabase, normalizeMetricsCache, normalizeData,
  normalizeRecord, normalizeRecordList, normalizeCacheClear, normalizeMetricsReset,
  normalizeLoadTestStart, normalizeLoadTestStop, normalizeLoadTestStatus, normalizeLoadTestResults,
  normalizeLoadTestConfig, normalizeHealthToggle, normalizeCloudWatch
} from './normalize.js';

/**
 * Endpoints the backend serves without a token (Section 4.7). Everything else
 * needs a token, so once auth is required we stop calling it (no request storm).
 */
const PUBLIC_GET_PATHS = new Set([
  '/api/health',
  '/api/instance-info',
  '/api/data',
  '/api/data/cached',
  '/api/data/uncached'
]);

function isPublicEndpoint(endpoint, method = 'GET') {
  if (String(method).toUpperCase() !== 'GET') return false;
  return PUBLIC_GET_PATHS.has(String(endpoint).split('?')[0]);
}

/** Thrown when a call is refused (or skipped) because the user must authenticate. */
export class AuthError extends Error {
  constructor(message = 'Authentication required') {
    super(message);
    this.name = 'AuthError';
  }
}

/**
 * Ask the user for a token - exactly once per auth cycle.
 * Why: many views fire requests in parallel; without this guard every 401 would
 * stack another toast and re-open the modal.
 */
export function requireAuth(message = 'Authentication required or token expired. Please enter access token.') {
  state.setToken('');
  if (!state.markAuthRequired()) return;
  showToast(message, 'warning');
  window.dispatchEvent(new CustomEvent('cp-auth-required'));
}

class ApiClient {
  constructor() {
    this.baseUrl = ''; // Same-origin through Nginx gateway or local dev
  }

  /**
   * Unified request handler with Bearer token authentication & header extraction
   */
  async request(endpoint, options = {}) {
    const method = options.method || 'GET';

    // Auth already required: do not hit the network for protected endpoints.
    if (state.get('authRequired') && !isPublicEndpoint(endpoint, method)) {
      throw new AuthError();
    }

    const url = `${this.baseUrl}${endpoint}`;
    const headers = {
      'Content-Type': 'application/json',
      ...options.headers
    };

    // Attach Bearer token from state/sessionStorage if present
    const token = state.get('token');
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    let response;
    try {
      response = await fetch(url, {
        ...options,
        headers,
        signal: controller.signal
      });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error('Request timed out after 10s (backend unreachable)');
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
    }

    // Capture real instance identity from X-Instance-ID header
    const instanceId = response.headers.get('X-Instance-ID') || null;
    const cacheStatus = response.headers.get('X-Cache-Status') || null;

    if (response.status === 401) {
      // Ignore a stale 401: the user saved a newer token while this request was in flight.
      if (state.get('token') === token) {
        requireAuth();
      }
      throw new AuthError('Unauthorized');
    }

    if (!response.ok) {
      let errorMsg = `HTTP Error ${response.status}: ${response.statusText}`;
      let detail;
      try {
        const errData = await response.json();
        if (errData && errData.detail !== undefined) {
          detail = errData.detail;
          errorMsg = formatApiError(errData.detail, errorMsg);
        }
      } catch (_) {}
      const err = new Error(errorMsg);
      err.status = response.status;
      err.detail = detail;
      throw err;
    }

    // Handle 204 No Content
    if (response.status === 204) {
      return { data: null, instanceId, cacheStatus };
    }

    const data = await response.json();
    return { data, instanceId, cacheStatus, status: response.status };
  }

  /**
   * Run a request, then pass `data` through its normalizer (docs/api-contract.md).
   * Why here: views must never see a raw payload, and this is the one place every REST call passes.
   */
  async _get(endpoint, normalizer, options) {
    const res = await this.request(endpoint, options);
    return { ...res, data: normalizer(res.data) };
  }

  // API Endpoints Specification (Section 5)
  async getHealth() {
    return this._get('/api/health', normalizeHealth);
  }

  async getHealthReady() {
    return this._get('/api/health/ready', normalizeHealthReady);
  }

  async getInstanceInfo() {
    return this._get('/api/instance-info', normalizeInstanceInfo);
  }

  async getInstances() {
    return this._get('/api/instances', normalizeInstancesResponse);
  }

  async getDatabaseHealth() {
    return this._get('/api/database/health', normalizeDatabaseHealth);
  }

  async getCacheHealth() {
    return this._get('/api/cache/health', normalizeCacheHealth);
  }

  async getMetrics(range = '15m') {
    return this._get(`/api/metrics?range=${encodeURIComponent(range)}`, normalizeMetrics);
  }

  async getMetricsRequests(range = '15m') {
    return this._get(`/api/metrics/requests?range=${encodeURIComponent(range)}`, normalizeMetricsRequests);
  }

  async getMetricsInstances(range = '15m') {
    return this._get(`/api/metrics/instances?range=${encodeURIComponent(range)}`, normalizeMetricsInstances);
  }

  async getMetricsDatabase(range = '15m') {
    return this._get(`/api/metrics/database?range=${encodeURIComponent(range)}`, normalizeMetricsDatabase);
  }

  async getMetricsCache(range = '15m') {
    return this._get(`/api/metrics/cache?range=${encodeURIComponent(range)}`, normalizeMetricsCache);
  }

  async getData(cache = true) {
    return this._get(`/api/data?cache=${Boolean(cache)}`, normalizeData);
  }

  async getDataCached() {
    return this._get('/api/data/cached', normalizeData);
  }

  async getDataUncached() {
    return this._get('/api/data/uncached', normalizeData);
  }

  async getRecords(page = 1, limit = 10, cache = false) {
    return this._get(`/api/test-records?page=${page}&limit=${limit}&cache=${cache}`, normalizeRecordList);
  }

  async createRecord(payload) {
    return this._get('/api/test-records', normalizeRecord, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  async updateRecord(id, payload) {
    return this._get(`/api/test-records/${id}`, normalizeRecord, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
  }

  async deleteRecord(id) {
    // 204 No Content: there is no payload to normalize.
    return this.request(`/api/test-records/${id}`, {
      method: 'DELETE'
    });
  }

  async clearCache() {
    return this._get('/api/cache/clear', normalizeCacheClear, {
      method: 'POST'
    });
  }

  async resetMetrics() {
    return this._get('/api/metrics/reset', normalizeMetricsReset, {
      method: 'POST'
    });
  }

  async startLoadTest(payload) {
    return this._get('/api/load-tests/start', normalizeLoadTestStart, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  async compareLoadTest(payload) {
    return this._get('/api/load-tests/compare', normalizeLoadTestStart, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  async stopLoadTest() {
    return this._get('/api/load-tests/stop', normalizeLoadTestStop, {
      method: 'POST'
    });
  }

  async getLoadTestStatus() {
    return this._get('/api/load-tests/status', normalizeLoadTestStatus);
  }

  async getLoadTestResults(limit = 10, page = 1) {
    return this._get(`/api/load-tests/results?page=${page}&limit=${limit}`, normalizeLoadTestResults);
  }

  async getLoadTestConfig() {
    return this._get('/api/load-tests/config', normalizeLoadTestConfig);
  }

  async toggleHealthFailure(targetOrDuration = null, durationS = 120) {
    const body = typeof targetOrDuration === 'string'
      ? { target: targetOrDuration, duration_s: durationS }
      : { duration_s: typeof targetOrDuration === 'number' ? targetOrDuration : durationS };
    return this._get('/api/admin/health-toggle', normalizeHealthToggle, {
      method: 'POST',
      body: JSON.stringify(body)
    });
  }

  async getCloudWatchSummary() {
    return this._get('/api/cloudwatch/summary', normalizeCloudWatch);
  }
}

export const api = new ApiClient();
