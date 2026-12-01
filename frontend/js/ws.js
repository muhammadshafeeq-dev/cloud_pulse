/**
 * CloudPulse Native WebSocket Client
 * Pure Vanilla JavaScript ES Module (Forbidden: Socket.IO)
 * Resilient Connection with Jittered Exponential Backoff & REST Polling Fallback
 *
 * Auth rules (Section 4.7): the token is sent in the first message, never in the URL.
 * No token / auth required => no connection attempts, no retries, no polling.
 */

import { state } from './state.js';
import { api, requireAuth } from './api.js';
import { normalizeWsMessage } from './normalize.js';

// Close code the server uses for "bad or missing token". Retrying cannot fix it.
const WS_CLOSE_UNAUTHORIZED = 4401;

class WebSocketManager {
  constructor() {
    this.socket = null;
    this.reconnectAttempts = 0;
    this.maxReconnectDelayMs = 30000;
    this.baseReconnectDelayMs = 1000;
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.pollingFallbackTimer = null;
    this.pollInFlight = false;
    this.isExplicitlyClosed = false;
    this.enabled = false;        // becomes true once the app calls connect()
    this.lastAuthToken = null;   // token already sent on the current socket

    // React to a token being saved or cleared.
    state.subscribe('auth', () => this._onAuthChange());
  }

  /** We may only talk to the server when we hold a token and it has not been rejected. */
  _canRun() {
    return Boolean(state.get('token')) && !state.get('authRequired');
  }

  /**
   * Connect to WebSocket server /ws/metrics
   */
  connect() {
    this.enabled = true;
    this.isExplicitlyClosed = false;

    if (!this._canRun()) {
      state.set('wsConnected', false);
      return;
    }
    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host;
    const wsUrl = `${protocol}//${host}/ws/metrics`;

    try {
      const socket = new WebSocket(wsUrl);
      this.socket = socket;
      this.lastAuthToken = null;

      socket.onopen = () => {
        this._onOpen();
      };

      socket.onmessage = (event) => {
        this._onMessage(event);
      };

      socket.onerror = (err) => {
        this._onError(err);
      };

      socket.onclose = (event) => {
        // Ignore events from a socket we already replaced or tore down.
        if (this.socket !== socket) return;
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
    this.enabled = false;
    this._teardown();
  }

  /** Stop everything: timers, polling, socket. Keeps `enabled` so a new token can reconnect. */
  _teardown() {
    this.isExplicitlyClosed = true;
    this._stopPingTimer();
    this._stopPollingFallback();
    this._clearReconnectTimer();
    this.lastAuthToken = null;
    if (this.socket) {
      const old = this.socket;
      this.socket = null; // detach first so its onclose is ignored
      try { old.close(); } catch (_) {}
    }
    state.set('wsConnected', false);
  }

  _clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  /**
   * Token saved or cleared.
   * - cleared: stop all retries and polling.
   * - saved + socket open: authenticate the existing socket (one auth message).
   * - saved + connecting: onopen will send it, so do nothing here.
   * - saved + no socket: reconnect now.
   */
  _onAuthChange() {
    if (!this.enabled) return;
    const token = state.get('token');

    if (!token) {
      this._teardown();
      return;
    }

    const socket = this.socket;
    if (socket && socket.readyState === WebSocket.OPEN) {
      if (token !== this.lastAuthToken) {
        this.send({ type: 'auth', token });
        this.lastAuthToken = token;
      }
      return;
    }
    if (socket && socket.readyState === WebSocket.CONNECTING) return;

    this.reconnectAttempts = 0;
    this._clearReconnectTimer();
    this.connect();
  }

  _onOpen() {
    this.reconnectAttempts = 0;
    state.set('wsConnected', true);
    this._stopPollingFallback();

    // Security Rule 4.7: Token is sent in the first message, NEVER in the URL
    const token = state.get('token');
    if (token) {
      this.send({ type: 'auth', token });
      this.lastAuthToken = token;
    }

    // Start client ping heartbeat
    this._startPingTimer();
  }

  _onMessage(event) {
    try {
      // Raw frame -> normalized message. Nothing below reads the raw payload.
      const msg = normalizeWsMessage(JSON.parse(event.data));
      if (!msg) return;

      switch (msg.type) {
        case 'auth_ok':
        case 'pong':
          // Handshake accepted / keep-alive received
          break;

        case 'metrics':
          // 1-second cluster aggregated metrics update (blocks the server did not send are null)
          if (msg.cluster) {
            state.update('cluster', { ...msg.cluster, lastUpdatedAt: msg.ts });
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
          state.set('instances', msg.instances);
          break;

        case 'requests_sample': {
          // Sampled request events batch
          const current = state.get('requests');
          if (!current.isPaused) {
            const combined = [...msg.items, ...current.items].slice(0, 100);
            state.update('requests', {
              items: combined,
              shown: msg.shown ?? combined.length,
              totalSampled: (current.totalSampled ?? 0) + msg.items.length,
              // Only trust a server total; otherwise stay unknown instead of guessing.
              totalGlobal: msg.totalGlobal ?? current.totalGlobal
            });
          }
          break;
        }

        case 'loadtest_update': {
          const run = msg.run;
          const active = run && ['starting', 'running', 'stopping'].includes(run.status);
          state.update('loadtest', { currentRun: active ? run : null });
          break;
        }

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
    this.socket = null;
    this.lastAuthToken = null;

    // 4401 = token rejected. Retrying with the same token can never succeed.
    if (event && event.code === WS_CLOSE_UNAUTHORIZED) {
      this._stopPollingFallback();
      this._clearReconnectTimer();
      requireAuth('WebSocket rejected the access token. Please enter a valid token.');
      return;
    }

    if (!this.isExplicitlyClosed && this._canRun()) {
      this._scheduleReconnect();
      this._startPollingFallback();
    } else {
      this._stopPollingFallback();
    }
  }

  _startPingTimer() {
    this._stopPingTimer();
    this.pingTimer = setInterval(() => {
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        this.send({ type: 'ping', ts: new Date().toISOString() });
      }
    }, 15000);
  }

  _stopPingTimer() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  /**
   * Exponential backoff with "equal jitter": half fixed, half random.
   * Why: after a server restart every browser would otherwise retry at the same instant.
   */
  _scheduleReconnect() {
    if (this.reconnectTimer || this.isExplicitlyClosed || !this._canRun()) return;

    const cap = Math.min(
      this.baseReconnectDelayMs * Math.pow(2, Math.min(this.reconnectAttempts, 10)),
      this.maxReconnectDelayMs
    );
    const delay = Math.round(cap / 2 + Math.random() * (cap / 2));
    this.reconnectAttempts++;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  /**
   * REST Polling Fallback when WebSocket is down (only while authenticated)
   */
  _startPollingFallback() {
    if (this.pollingFallbackTimer || !this._canRun()) return;
    this.pollingFallbackTimer = setInterval(async () => {
      if (!this._canRun()) {
        this._stopPollingFallback();
        return;
      }
      if (this.pollInFlight) return; // never stack requests on a slow backend
      this.pollInFlight = true;
      try {
        const { data } = await api.getMetrics('5m');
        if (data && data.cluster) {
          state.update('cluster', data.cluster);
        }
        if (data && data.instances) {
          state.set('instances', data.instances);
        }
      } catch (_) {
        // Errors (including 401) are handled centrally in api.js.
      } finally {
        this.pollInFlight = false;
      }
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
