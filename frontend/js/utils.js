/**
 * CloudPulse Utilities & Helper Functions
 * Pure Vanilla JavaScript ES Module
 */

/**
 * True when a value is "unknown": null, undefined or NaN.
 * Why: a missing measurement must never be shown as 0 or as an invented number.
 */
export function isUnknown(value) {
  return value === null || value === undefined || (typeof value === 'number' && Number.isNaN(value));
}

/**
 * Format any value for display; unknown values render as "-" (Rule: no fake data).
 * Usage: fmt(cl.rps, { digits: 1 }), fmt(x, { digits: 1, suffix: '%' }), fmt(n, { locale: true })
 */
export function fmt(value, { digits, suffix = '', locale = false } = {}) {
  if (isUnknown(value)) return '-';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '-';
    let text;
    if (locale) {
      text = digits !== undefined
        ? value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
        : value.toLocaleString('en-US');
    } else {
      text = digits !== undefined ? value.toFixed(digits) : String(value);
    }
    return text + suffix;
  }
  const text = String(value);
  return text === '' ? '-' : text + suffix;
}

/**
 * Format numbers with comma separators (e.g. 10000 -> "10,000"). Unknown -> "-".
 */
export function formatNumber(num) {
  if (isUnknown(num) || num === '' || Number.isNaN(Number(num))) return '-';
  return Number(num).toLocaleString('en-US');
}

/**
 * Format durations nicely (e.g. 12.45 ms or 1.25 s). Unknown -> "-".
 */
export function formatDuration(ms) {
  if (isUnknown(ms) || ms === '' || Number.isNaN(Number(ms))) return '-';
  const val = Number(ms);
  if (val < 1) return `${(val * 1000).toFixed(0)} µs`;
  if (val < 1000) return `${val.toFixed(1)} ms`;
  return `${(val / 1000).toFixed(2)} s`;
}

/**
 * Format byte sizes (e.g. 1048576 -> "1.0 MB"). Unknown -> "-"; a real 0 stays "0 B".
 */
export function formatBytes(bytes) {
  if (isUnknown(bytes) || bytes === '' || Number.isNaN(Number(bytes))) return '-';
  if (Number(bytes) === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(sizes.length - 1, Math.max(0, Math.floor(Math.log(bytes) / Math.log(k))));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

/**
 * Format time to HH:MM:SS. Missing/invalid -> "-".
 */
export function formatTime(timestamp) {
  if (!timestamp) return '-';
  const date = new Date(timestamp);
  if (isNaN(date.getTime())) return '-';
  return date.toTimeString().split(' ')[0];
}

/**
 * Format full date & time (YYYY-MM-DD HH:MM:SS). Missing/invalid -> "-".
 */
export function formatDateTime(timestamp) {
  if (!timestamp) return '-';
  const d = new Date(timestamp);
  if (isNaN(d.getTime())) return '-';
  return d.toISOString().replace('T', ' ').substring(0, 19);
}

/**
 * Safe text setter to prevent XSS (replaces innerHTML with textContent)
 */
export function setText(selectorOrElement, text) {
  const target = typeof selectorOrElement === 'string'
    ? document.querySelector(selectorOrElement)
    : selectorOrElement;
  if (target) {
    target.textContent = text !== null && text !== undefined ? String(text) : '';
  }
}

/**
 * Create DOM element helper with safe attributes and text
 */
export function createElement(tag, className = '', textContent = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (textContent) node.textContent = textContent;
  return node;
}

/**
 * Safe element builder: createElement + textContent only, never innerHTML.
 * Why: server/user data (record names, endpoints...) must always be inserted as text.
 *
 *   el('td', { class: 'mono', text: rec.name })
 *   el('tr', {}, el('td', { text: a }), el('td', { text: b }))
 *
 * props: class | className, text, dataset {k: v}, attrs {name: value}, style (static string only)
 * children: Nodes are appended; strings/numbers become text nodes; null/undefined are skipped.
 * Event-handler attributes (on*) and innerHTML/outerHTML are refused on purpose.
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  const { class: cls, className, text, dataset, attrs, style } = props || {};
  if (cls || className) node.className = cls || className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  if (style) node.setAttribute('style', style);
  if (dataset) {
    Object.keys(dataset).forEach((k) => {
      node.dataset[k] = String(dataset[k]);
    });
  }
  if (attrs) {
    Object.keys(attrs).forEach((name) => {
      const lower = name.toLowerCase();
      if (lower.startsWith('on') || lower === 'innerhtml' || lower === 'outerhtml') return;
      node.setAttribute(name, String(attrs[name]));
    });
  }
  children.flat().forEach((child) => {
    if (child === null || child === undefined || child === false) return;
    node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  });
  return node;
}

/**
 * Turn any API error shape into one readable sentence.
 * Handles: string detail, FastAPI 422 arrays [{loc, msg, type}], {detail: ...}, {message}, Error.
 */
export function formatApiError(input, fallback = 'Request failed') {
  if (isUnknown(input)) return fallback;
  if (typeof input === 'string') return input || fallback;
  if (input instanceof Error) return input.message || fallback;

  if (Array.isArray(input)) {
    const parts = input.map((item) => {
      if (typeof item === 'string') return item;
      if (item && typeof item === 'object') {
        const msg = item.msg || item.message;
        if (!msg) return null;
        // loc looks like ["body", "name"]; drop the transport part so users see the field.
        const loc = Array.isArray(item.loc)
          ? item.loc.filter((p) => !['body', 'query', 'path', 'header'].includes(p)).join('.')
          : '';
        return loc ? `${loc}: ${msg}` : String(msg);
      }
      return null;
    }).filter(Boolean);
    return parts.length ? parts.join('; ') : fallback;
  }

  if (typeof input === 'object') {
    if ('detail' in input) return formatApiError(input.detail, fallback);
    if (input.msg) return String(input.msg);
    if (input.message) return String(input.message);
  }
  return fallback;
}

/**
 * Real backend counts from state (never invented).
 * Prefers server-reported cluster counts; otherwise derives from the instance heartbeat map.
 * Returns null when nothing is known.
 */
export function getBackendCounts(s) {
  const c = (s && s.cluster) || {};
  if (!isUnknown(c.activeBackendsCount) && !isUnknown(c.totalBackendsCount)) {
    return { active: c.activeBackendsCount, total: c.totalBackendsCount };
  }
  const list = Object.values((s && s.instances) || {}).filter(Boolean);
  if (list.length === 0) return null;
  return {
    active: list.filter((i) => String(i.status).toLowerCase() === 'healthy').length,
    total: list.length
  };
}

/**
 * Paint a status badge from a real status string. 'unknown' / missing is neutral, never "Healthy".
 */
export function applyStatusBadge(selectorOrElement, status) {
  const target = typeof selectorOrElement === 'string'
    ? document.querySelector(selectorOrElement)
    : selectorOrElement;
  if (!target) return;
  const value = isUnknown(status) || status === '' ? 'unknown' : String(status).toLowerCase();
  if (value === 'unknown') {
    target.textContent = 'Unknown';
    target.className = 'badge badge-instance-unknown';
  } else if (value === 'healthy' || value === 'ok') {
    target.textContent = 'Healthy';
    target.className = 'badge badge-status-2xx';
  } else {
    target.textContent = value.charAt(0).toUpperCase() + value.slice(1);
    target.className = 'badge badge-status-5xx';
  }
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
    toastContainer.setAttribute('aria-live', 'polite');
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
  toast.setAttribute('data-toast', '1');
  if (type === 'danger' || type === 'warning') {
    toast.setAttribute('role', 'alert');
  }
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

/**
 * Render an inline error banner with a Retry button inside `container` (no innerHTML).
 */
export function showError(container, message, retryFn) {
  const target = typeof container === 'string' ? document.querySelector(container) : container;
  if (!target) return;
  target.replaceChildren(
    el(
      'div',
      { class: 'callout callout-danger', style: 'justify-content: space-between; align-items: center;' },
      el('div', {}, el('strong', { class: 'callout-title', text: 'Unable to load data' }), el('div', { style: 'font-size: var(--font-xs);', text: message || 'Backend unreachable.' })),
      retryFn
        ? el('button', { class: 'btn btn-secondary btn-sm', text: 'Retry', onClick: () => { clearError(target); retryFn(); } })
        : null
    )
  );
}

export function clearError(container) {
  const target = typeof container === 'string' ? document.querySelector(container) : container;
  if (target) target.replaceChildren();
}
