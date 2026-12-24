/** DOM helpers, icons, dialogs, toasts and formatting for Roost. */

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  home: ['M3 11.5 12 3l9 8.5', 'M5.5 10v10h13V10', 'M9.5 20v-6h5v6'],
  wallet: ['M4 6.5h15a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 18.5H4A1.5 1.5 0 0 1 2.5 17V8A1.5 1.5 0 0 1 4 6.5Z', 'M2.5 9.5h19', 'M16 13.5h.01'],
  check: ['M20 6 9 17l-5-5'],
  checkCircle: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', 'm8.5 12.5 2.4 2.4 4.8-5'],
  cart: ['M3 4h2l2.2 10.2a1.5 1.5 0 0 0 1.5 1.2h8.7a1.5 1.5 0 0 0 1.4-1l1.7-5.4H6', 'M10 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm7 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z'],
  package: ['m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z', 'm4.3 7.7 7.7 4.4 7.7-4.4', 'M12 12v9'],
  calendar: ['M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z', 'M8 3v4M16 3v4M4 10h16'],
  note: ['M6 3h12a1 1 0 0 1 1 1v16l-3.5-2.3L12 20l-3.5-2.3L5 20V4a1 1 0 0 1 1-1Z', 'M9 8h6M9 12h6'],
  house: ['M3 11.5 12 4l9 7.5', 'M5.5 10v10h13V10', 'M10 20v-5h4v5'],
  heart: ['M20.8 5.8a5.2 5.2 0 0 0-7.4 0L12 7.2l-1.4-1.4a5.2 5.2 0 0 0-7.4 7.4L12 22l8.8-8.8a5.2 5.2 0 0 0 0-7.4Z'],
  settings: ['M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z', 'M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21h-4v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3v-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.5V3h4v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1h.1v4h-.1a1.7 1.7 0 0 0-1.5 1Z'],
  plus: ['M12 5v14M5 12h14'],
  menu: ['M4 7h16M4 12h16M4 17h16'],
  x: ['M6 6l12 12M18 6 6 18'],
  chevronRight: ['m9 5 7 7-7 7'],
  arrowLeft: ['M19 12H5M11 18l-6-6 6-6'],
  users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M22 21v-2a4 4 0 0 0-3-3.9', 'M16 3.1a4 4 0 0 1 0 7.8'],
  sparkles: ['m12 3 1.4 4.1L17.5 8.5l-4.1 1.4L12 14l-1.4-4.1L6.5 8.5l4.1-1.4L12 3Z', 'm19 14 .8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8L19 14Z', 'm5 14 .6 1.7L7.3 16l-1.7.6L5 18.3l-.6-1.7L2.7 16l1.7-.3L5 14Z'],
  book: ['M4 4.5A2.5 2.5 0 0 1 6.5 2H20v18H6.5A2.5 2.5 0 0 0 4 22V4.5Z', 'M4 17.5A2.5 2.5 0 0 1 6.5 15H20', 'M8 6h8M8 10h5'],
  mapPin: ['M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z', 'M12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z'],
  flag: ['M5 22V4', 'M5 4c5-3 9 3 14 0v10c-5 3-9-3-14 0'],
  trash: ['M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15', 'M10 11v6M14 11v6'],
  edit: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5Z'],
  download: ['M12 3v12M7 10l5 5 5-5M4 21h16'],
  logout: ['M10 17l5-5-5-5', 'M15 12H3', 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4'],
  copy: ['M9 9h11v11H9z', 'M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1'],
  wifi: ['M2 8.8a16 16 0 0 1 20 0', 'M5 12.3a11 11 0 0 1 14 0', 'M8.5 15.8a6 6 0 0 1 7 0', 'M12 19h.01'],
  key: ['M21 2 15 8', 'M18 5l3 3', 'M11.5 8.5a4.5 4.5 0 1 0 4 8l-2.5 2.5 2 2-2 2 2 2-4 1-2-2-2 2-2-4 5-5a4.5 4.5 0 0 0-1-8.5Z'],
  info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 11v6M12 7h.01'],
  alert: ['m10.3 3.9-8 14A1.8 1.8 0 0 0 3.8 21h16.4a1.8 1.8 0 0 0 1.5-3.1l-8-14a1.8 1.8 0 0 0-3.4 0Z', 'M12 9v4M12 17h.01'],
  thumbUp: ['M7 10v11H3V10h4Z', 'M7 10l3.5-7a2 2 0 0 1 3.7 1.3L13 9h5.5a2 2 0 0 1 2 2.4l-1.4 7a2 2 0 0 1-2 1.6H7'],
  thumbDown: ['M17 14V3h4v11h-4Z', 'M17 14l-3.5 7a2 2 0 0 1-3.7-1.3L11 15H5.5a2 2 0 0 1-2-2.4l1.4-7a2 2 0 0 1 2-1.6H17'],
  target: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z', 'M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z'],
  clock: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 6v6l4 2'],
  camera: ['M4 7h3l1.5-2h7L17 7h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z', 'M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z'],
  lock: ['M6 10h12a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z', 'M8 10V7a4 4 0 0 1 8 0v3'],
  link: ['M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.2 1.2', 'M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.2-1.2'],
  arrowUp: ['M12 19V5M5 12l7-7 7 7'],
  arrowDown: ['M12 5v14M19 12l-7 7-7-7'],
  grid: ['M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'],
};

export function icon(name, size = 20) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const d of ICONS[name] || ICONS.info) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class' || key === 'className') {
      el.className = Array.isArray(value) ? value.filter(Boolean).join(' ') : String(value);
    } else if (key === 'text') {
      el.textContent = String(value);
    } else if (key === 'dataset') {
      for (const [dataKey, dataValue] of Object.entries(value)) el.dataset[dataKey] = String(dataValue);
    } else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'value') {
      el.value = value;
    } else if (key === 'checked' || key === 'selected' || key === 'disabled' || key === 'required' || key === 'hidden') {
      if (value) el[key] = true;
      if (key === 'disabled' || key === 'required' || key === 'hidden') el.setAttribute(key, '');
    } else if (value === true) {
      el.setAttribute(key, '');
    } else {
      el.setAttribute(key, String(value));
    }
  }
  appendChildren(el, children);
  return el;
}

export function appendChildren(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false || child === true) continue;
    el.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

export function setChildren(el, ...children) {
  clear(el);
  appendChildren(el, children);
  return el;
}

export function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase() || '?';
}

const AVATAR_CLASSES = {
  '#8b7355': 'avatar--clay',
  '#a65d57': 'avatar--rose',
  '#5d7a8a': 'avatar--slate',
  '#6b7a5d': 'avatar--moss',
  '#7d6a8b': 'avatar--plum',
  '#a3844e': 'avatar--gold',
};

export function avatar(name, color, { size = '', class: extraClass = '' } = {}) {
  const cls = AVATAR_CLASSES[String(color || '').toLowerCase()] || 'avatar--clay';
  return h('span', { class: ['avatar', cls, size === 'large' ? 'avatar--large' : '', extraClass], 'aria-hidden': 'true' }, initials(name));
}

export function button(label, attrs = {}, iconName = null) {
  return h('button', { type: 'button', class: 'btn', ...attrs },
    iconName ? icon(iconName, 18) : null,
    label ? h('span', {}, label) : null);
}

export function iconButton(label, attrs = {}, iconName = 'x') {
  return h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, ...attrs }, icon(iconName, 22));
}

export function field(labelText, control, { hint = null, error = null, forId = null } = {}) {
  const id = forId || control.id || `f-${Math.random().toString(36).slice(2, 9)}`;
  control.id = id;
  return h('div', { class: 'field' },
    h('label', { class: 'field__label', for: id }, labelText),
    control,
    hint ? h('span', { class: 'field__hint' }, hint) : null,
    error ? h('span', { class: 'field__error', role: 'alert' }, error) : null);
}

export function toast(message, { tone = '', timeout = 4200 } = {}) {
  const host = document.getElementById('toasts');
  if (!host) return;
  const node = h('div', { class: ['toast', tone ? `toast--${tone}` : ''] }, message);
  host.appendChild(node);
  const remove = () => node.remove();
  setTimeout(remove, timeout);
  node.addEventListener('click', remove);
}

export function openDialog(title, content, { actions = [], className = '' } = {}) {
  const dialog = h('dialog', { class: className });
  const close = () => { try { dialog.close(); } catch { /* ignore */ } };
  const head = h('div', { class: 'dialog__head' },
    h('h2', { class: 'dialog__title' }, title),
    iconButton('Close', { class: 'icon-btn icon-btn--ghost dialog__close', onclick: close }, 'x'));
  const body = h('div', { class: 'dialog__body' });
  if (content instanceof Node) body.appendChild(content);
  else if (typeof content === 'string') body.appendChild(h('p', { class: 'muted' }, content));
  for (const action of actions) {
    if (action) body.appendChild(action);
  }
  dialog.append(head, body);
  dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.appendChild(dialog);
  dialog.showModal();
  return { dialog, close, body };
}

export function setBusy(buttonEl, busy) {
  if (!buttonEl) return;
  buttonEl.disabled = Boolean(busy);
  buttonEl.setAttribute('aria-busy', busy ? 'true' : 'false');
}

/** A small confirmation dialog that resolves true only when the action is confirmed. */
export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false, onConfirm }) {
  return new Promise((resolve) => {
    const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const cancel = h('button', { type: 'button', class: 'btn', onclick: () => { finish(false); dialog.close(); } }, 'Cancel');
    const confirm = button(confirmLabel, { class: danger ? 'btn btn--danger' : 'btn btn--primary', type: 'submit' }, danger ? 'trash' : 'check');
    const form = h('form', { class: 'form', novalidate: true },
      errorEl,
      h('p', { class: 'muted' }, message),
      h('div', { class: 'dialog__actions' }, cancel, confirm));
    const { dialog } = openDialog(title, form);
    dialog.addEventListener('close', () => finish(false));
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      errorEl.hidden = true;
      setBusy(confirm, true);
      try {
        if (onConfirm) await onConfirm();
        finish(true);
        dialog.close();
      } catch (error) {
        errorEl.hidden = false;
        errorEl.textContent = error.message || 'That did not work. Try again.';
        setBusy(confirm, false);
      }
    });
  });
}

export function formatCents(cents, { currency = 'EUR', locale = 'en' } = {}) {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(Number(cents || 0) / 100);
  } catch {
    return `€${(Number(cents || 0) / 100).toFixed(2)}`;
  }
}

export function formatDay(value, { locale = 'en', withYear = false } = {}) {
  if (!value) return '';
  const date = new Date(String(value).length === 10 ? `${value}T12:00:00Z` : value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short', day: 'numeric', month: 'short',
    ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC',
  }).format(date);
}

export function formatDateTime(value, { locale = 'en' } = {}) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

export function monthShort(value) {
  const date = new Date(`${value}T12:00:00Z`);
  return new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' }).format(date).toUpperCase();
}

export function dayNumber(value) {
  return String(value || '').slice(8, 10) || '–';
}

export function relativeDays(days, t) {
  const n = Number(days);
  if (!Number.isFinite(n)) return '';
  if (n === 0) return t('common.today');
  if (n === 1) return t('common.tomorrow');
  if (n === -1) return t('common.yesterday');
  if (n > 1) return t('common.inDays', { n });
  return t('common.daysAgo', { n: Math.abs(n) });
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

export function nowLocalInput() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 16);
}

export function errorMessage(error, fallback = 'Something went wrong. Try again.') {
  if (!error) return fallback;
  if (typeof error === 'string') return error;
  return error.message || fallback;
}

export function emptyState(title, body, action = null) {
  return h('div', { class: 'empty' },
    h('p', { class: 'empty__title' }, title),
    body ? h('p', { class: 'empty__body' }, body) : null,
    action);
}

export function pageHead({ eyebrow = null, title, lede = null, actions = [] }) {
  return h('header', { class: 'page-head' },
    h('div', { class: 'page-head__main' },
      eyebrow ? h('p', { class: 'page-head__eyebrow' }, eyebrow) : null,
      h('h1', { class: 'page-head__title' }, title),
      lede ? h('p', { class: 'page-head__lede' }, lede) : null),
    actions.length ? h('div', { class: 'page-head__actions' }, ...actions) : null);
}
