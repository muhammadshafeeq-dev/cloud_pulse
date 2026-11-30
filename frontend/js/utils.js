/**
 * CloudPulse Utilities & Helper Functions
 * Pure Vanilla JavaScript ES Module
 */

/**
 * Format numbers with comma separators (e.g. 10000 -> "10,000")
 */
export function formatNumber(num) {
  if (num === null || num === undefined || isNaN(num)) return '0';
  return Number(num).toLocaleString('en-US');
}

/**
 * Format durations nicely (e.g. 12.45 ms or 1.25 s)
 */
export function formatDuration(ms) {
  if (ms === null || ms === undefined || isNaN(ms)) return '0 ms';
  const val = Number(ms);
  if (val < 1) return `${(val * 1000).toFixed(0)} µs`;
  if (val < 1000) return `${val.toFixed(1)} ms`;
  return `${(val / 1000).toFixed(2)} s`;
}

/**
 * Format byte sizes (e.g. 1048576 -> "1.0 MB")
 */
export function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

/**
 * Format time to HH:MM:SS
 */
export function formatTime(timestamp) {
  if (!timestamp) return '--:--:--';
  const date = new Date(timestamp);
  if (isNaN(date.getTime())) return '--:--:--';
  return date.toTimeString().split(' ')[0];
}

/**
 * Format full date & time (YYYY-MM-DD HH:MM:SS)
 */
export function formatDateTime(timestamp) {
  if (!timestamp) return '--';
  const d = new Date(timestamp);
  if (isNaN(d.getTime())) return '--';
  return d.toISOString().replace('T', ' ').substring(0, 19);
}

/**
 * Safe text setter to prevent XSS (replaces innerHTML with textContent)
 */
export function setText(selectorOrElement, text) {
  const el = typeof selectorOrElement === 'string' 
    ? document.querySelector(selectorOrElement) 
    : selectorOrElement;
  if (el) {
    el.textContent = text !== null && text !== undefined ? String(text) : '';
  }
}

/**
 * Create DOM element helper with safe attributes and text
 */
export function createElement(tag, className = '', textContent = '') {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (textContent) el.textContent = textContent;
  return el;
}

/**
 * Get instance color theme & badge class
 */
export function getInstanceMeta(instanceId) {
  if (!instanceId) return { label: 'Unknown', badgeClass: 'badge-instance-unknown', color: '#64748b' };
  const lower = String(instanceId).toLowerCase();
  if (lower.includes('backend-a') || lower === 'a') {
    return { label: 'Backend-A', badgeClass: 'badge-instance-a', color: '#3b82f6' };
  }
  if (lower.includes('backend-b') || lower === 'b') {
    return { label: 'Backend-B', badgeClass: 'badge-instance-b', color: '#a855f7' };
  }
  return { label: instanceId, badgeClass: 'badge-instance-unknown', color: '#64748b' };
}

/**
 * Simple Toast Notification
 */
export function showToast(message, type = 'info') {
  let toastContainer = document.getElementById('toast-container');
  if (!toastContainer) {
    toastContainer = createElement('div');
    toastContainer.id = 'toast-container';
    toastContainer.style.cssText = `
      position: fixed;
      bottom: 24px;
      right: 24px;
      z-index: 9999;
      display: flex;
      flex-direction: column;
      gap: 8px;
      pointer-events: none;
    `;
    document.body.appendChild(toastContainer);
  }

  const toast = createElement('div', `callout callout-${type}`);
  toast.style.cssText = `
    box-shadow: var(--shadow-lg);
    min-width: 280px;
    max-width: 400px;
    margin-bottom: 0;
    pointer-events: auto;
    animation: toast-in 0.25s ease-out;
  `;
  toast.textContent = message;

  toastContainer.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.3s ease-out';
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

/**
 * Debounce utility
 */
export function debounce(fn, delay) {
  let timer = null;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}
