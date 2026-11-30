/**
 * CloudPulse API Client (Fetch API wrapper)
 * Pure Vanilla JavaScript ES Module (Forbidden: Axios)
 */

import { state } from './state.js';
import { showToast } from './utils.js';

class ApiClient {
  constructor() {
    this.baseUrl = ''; // Same-origin through Nginx gateway or local dev
  }

  /**
   * Unified request handler with Bearer token authentication & header extraction
   */
  async request(endpoint, options = {}) {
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

    try {
      const response = await fetch(url, {
        ...options,
        headers
      });

      // Capture real instance identity from X-Instance-ID header
      const instanceId = response.headers.get('X-Instance-ID') || null;
      const cacheStatus = response.headers.get('X-Cache-Status') || null;

      if (response.status === 401) {
        state.setToken('');
        showToast('Authentication required or token expired. Please enter access token.', 'warning');
        window.dispatchEvent(new CustomEvent('cp-auth-required'));
        throw new Error('Unauthorized');
      }

      if (!response.ok) {
        let errorMsg = `HTTP Error ${response.status}: ${response.statusText}`;
        try {
          const errData = await response.json();
          if (errData && errData.detail) errorMsg = errData.detail;
        } catch (_) {}
        throw new Error(errorMsg);
      }

      // Handle 204 No Content
      if (response.status === 204) {
        return { data: null, instanceId, cacheStatus };
      }

      const data = await response.json();
      return { data, instanceId, cacheStatus, status: response.status };

    } catch (err) {
      // If live backend is not yet reachable and Demo mode is enabled, supply realistic mock response
      if (state.get('isDemoMode') && (err.name === 'TypeError' || err.message === 'Failed to fetch')) {
        return this._getMockResponse(endpoint, options);
      }
      throw err;
    }
  }

  // API Endpoints Specification (Section 5)
  async getHealth() {
    return this.request('/api/health');
  }

  async getHealthReady() {
    return this.request('/api/health/ready');
  }

  async getInstanceInfo() {
    return this.request('/api/instance-info');
  }

  async getInstances() {
    return this.request('/api/instances');
  }

  async getMetrics(range = '15m') {
    return this.request(`/api/metrics?range=${encodeURIComponent(range)}`);
  }

  async getData(cache = true) {
    return this.request(`/api/data?cache=${Boolean(cache)}`);
  }

  async getDataCached() {
    return this.request('/api/data/cached');
  }

  async getDataUncached() {
    return this.request('/api/data/uncached');
  }

  async getRecords(page = 1, limit = 10, cache = false) {
    return this.request(`/api/test-records?page=${page}&limit=${limit}&cache=${cache}`);
  }

  async createRecord(payload) {
    return this.request('/api/test-records', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  async updateRecord(id, payload) {
    return this.request(`/api/test-records/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
  }

  async deleteRecord(id) {
    return this.request(`/api/test-records/${id}`, {
      method: 'DELETE'
    });
  }

  async clearCache() {
    return this.request('/api/cache/clear', {
      method: 'POST'
    });
  }

  async resetMetrics() {
    return this.request('/api/metrics/reset', {
      method: 'POST'
    });
  }

  async startLoadTest(payload) {
    return this.request('/api/load-tests/start', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  async stopLoadTest() {
    return this.request('/api/load-tests/stop', {
      method: 'POST'
    });
  }

  async getLoadTestStatus() {
    return this.request('/api/load-tests/status');
  }

  async getLoadTestResults(limit = 10) {
    return this.request(`/api/load-tests/results?limit=${limit}`);
  }

  async toggleHealthFailure(durationSeconds = 120) {
    return this.request('/api/admin/health-toggle', {
      method: 'POST',
      body: JSON.stringify({ duration_seconds: durationSeconds })
    });
  }

  async getCloudWatchSummary() {
    return this.request('/api/cloudwatch/summary');
  }

  /**
   * Educational Standalone Preview Mocks (Used when user toggles Demo Mode)
   */
  _getMockResponse(endpoint, options = {}) {
    if (endpoint.includes('/api/health')) {
      return { data: { status: 'healthy', timestamp: new Date().toISOString() }, instanceId: 'backend-a', cacheStatus: 'bypass' };
    }
    if (endpoint.includes('/api/instances')) {
      return {
        data: {
          instances: [
            { id: 'backend-a', hostname: 'cloudpulse-app-a', container_id: 'c8f12a149', port: 8001, status: 'healthy', uptime_s: 3640, requests_count: 14205, avg_latency_ms: 18.2, rps: 84.5, cpu_percent: 24.1, last_heartbeat: new Date().toISOString() },
            { id: 'backend-b', hostname: 'cloudpulse-app-b', container_id: 'e499d07b2', port: 8002, status: 'healthy', uptime_s: 3640, requests_count: 13980, avg_latency_ms: 19.1, rps: 82.1, cpu_percent: 26.4, last_heartbeat: new Date().toISOString() }
          ]
        },
        instanceId: 'backend-a',
        cacheStatus: 'bypass'
      };
    }
    if (endpoint.includes('/api/data/cached')) {
      return { data: { message: 'Loaded 50,000 aggregated records', count: 50000, execution_ms: 1.8, cached: true }, instanceId: 'backend-a', cacheStatus: 'hit' };
    }
    if (endpoint.includes('/api/data/uncached')) {
      return { data: { message: 'Loaded 50,000 aggregated records from PostgreSQL', count: 50000, execution_ms: 124.5, cached: false }, instanceId: 'backend-b', cacheStatus: 'miss' };
    }
    if (endpoint.includes('/api/test-records')) {
      return {
        data: {
          items: [
            { id: 1, name: 'Cloud Cluster Alpha', description: 'Primary distributed node set', value: 94.2, category: 'Compute', source: 'seed', created_at: new Date().toISOString() },
            { id: 2, name: 'Cache Layer Bravo', description: 'Redis volatile-lru hot cache', value: 12.5, category: 'Cache', source: 'seed', created_at: new Date().toISOString() },
            { id: 3, name: 'PG Connection Pool', description: 'Asyncpg pool with 10 max connections', value: 8.0, category: 'Database', source: 'manual', created_at: new Date().toISOString() }
          ],
          total: 50000,
          page: 1,
          limit: 10
        },
        instanceId: 'backend-a',
        cacheStatus: 'bypass'
      };
    }
    return { data: { success: true }, instanceId: 'backend-a', cacheStatus: 'bypass' };
  }
}

export const api = new ApiClient();
