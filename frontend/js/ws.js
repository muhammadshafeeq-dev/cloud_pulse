/**
 * CloudPulse Native WebSocket Client
 * Pure Vanilla JavaScript ES Module (Forbidden: Socket.IO)
 * Resilient Connection with Exponential Backoff & REST Polling Fallback
 */

import { state } from './state.js';
import { api } from './api.js';

class WebSocketManager {
  constructor() {
    this.socket = null;
    this.reconnectAttempts = 0;
    this.maxReconnectDelayMs = 30000;
    this.baseReconnectDelayMs = 1000;
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.pollingFallbackTimer = null;
    this.isExplicitlyClosed = false;
  }

  /**
   * Connect to WebSocket server /ws/metrics
   */
  connect() {
    this.isExplicitlyClosed = false;
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host;
    const wsUrl = `${protocol}//${host}/ws/metrics`;

    try {
      this.socket = new WebSocket(wsUrl);

      this.socket.onopen = () => {
        this._onOpen();
      };

      this.socket.onmessage = (event) => {
        this._onMessage(event);
      };

      this.socket.onerror = (err) => {
        this._onError(err);
      };

      this.socket.onclose = (event) => {
        this._onClose(event);
      };

    } catch (err) {
      console.warn('Failed to initiate WebSocket connection:', err);
      this._scheduleReconnect();
    }
  }

  /**
   * Close connection explicitly
   */
  disconnect() {
    this.isExplicitlyClosed = true;
    this._stopPingTimer();
    this._stopPollingFallback();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
    state.set('wsConnected', false);
  }

  _onOpen() {
    this.reconnectAttempts = 0;
    state.set('wsConnected', true);
    this._stopPollingFallback();

    // Security Rule 4.7: Token is sent in the first message, NEVER in the URL
    const token = state.get('token');
    if (token) {
      this.send({ type: 'auth', token });
    }

    // Start client ping heartbeat
    this._startPingTimer();
  }

  _onMessage(event) {
    try {
      const msg = JSON.parse(event.data);
      if (!msg || !msg.type) return;

      switch (msg.type) {
        case 'pong':
          // Keep-alive received
          break;

        case 'metrics':
          // 1-second cluster aggregated metrics update
          if (msg.cluster) {
            state.update('cluster', msg.cluster);
          }
          if (msg.database) {
            state.update('database', msg.database);
          }
          if (msg.cache) {
            state.update('cache', msg.cache);
          }
          break;

        case 'instances':
          // Heartbeat map from all backends
          if (msg.instances) {
            state.set('instances', msg.instances);
          }
          break;

        case 'requests_sample':
          // Sampled request events batch
          if (Array.isArray(msg.items)) {
            const current = state.get('requests');
            if (!current.isPaused) {
              const combined = [...msg.items, ...current.items].slice(0, 100);
              state.update('requests', {
                items: combined,
                totalSampled: (current.totalSampled || 0) + msg.items.length,
                totalGlobal: msg.total_global || (current.totalGlobal + msg.items.length)
              });
            }
          }
          break;

        case 'loadtest_update':
          // Live status update for running Locust test
          state.update('loadtest', { currentRun: msg.run });
          break;

        default:
          break;
      }
    } catch (err) {
      console.warn('Failed to parse WebSocket message:', err);
    }
  }

  _onError(err) {
    console.warn('WebSocket encountered error:', err);
    state.set('wsConnected', false);
  }

  _onClose(event) {
    state.set('wsConnected', false);
    this._stopPingTimer();

    if (!this.isExplicitlyClosed) {
      this._scheduleReconnect();
      this._startPollingFallback();
    }
  }

  _startPingTimer() {
    this._stopPingTimer();
    this.pingTimer = setInterval(() => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        this.send({ type: 'ping', timestamp: Date.now() });
      }
    }, 15000);
  }

  _stopPingTimer() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  _scheduleReconnect() {
    if (this.reconnectTimer || this.isExplicitlyClosed) return;

    const delay = Math.min(
      this.baseReconnectDelayMs * Math.pow(2, this.reconnectAttempts),
      this.maxReconnectDelayMs
    );
    this.reconnectAttempts++;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  /**
   * REST Polling Fallback when WebSocket is down
   */
  _startPollingFallback() {
    if (this.pollingFallbackTimer) return;
    this.pollingFallbackTimer = setInterval(async () => {
      try {
        const { data } = await api.getMetrics('5m');
        if (data && data.cluster) {
          state.update('cluster', data.cluster);
        }
        if (data && data.instances) {
          state.set('instances', data.instances);
        }
      } catch (_) {}
    }, 2500);
  }

  _stopPollingFallback() {
    if (this.pollingFallbackTimer) {
      clearInterval(this.pollingFallbackTimer);
      this.pollingFallbackTimer = null;
    }
  }

  send(payload) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(payload));
    }
  }
}

export const ws = new WebSocketManager();
