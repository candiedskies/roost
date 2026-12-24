/** Roost client entry: session boot, shell, navigation and view dispatch. */
import { api, setCsrfToken } from '/api.js';
import { initI18n, t, setLocale, getLocale } from '/i18n.js';
import { h, setChildren, icon, iconButton, toast, avatar, clear } from '/ui.js';
import { renderSetupView, renderLoginView, renderJoinView } from '/views/auth.js';
import { renderHomeView } from '/views/home.js';
import { renderMoneyView } from '/views/money.js';
import { renderChoresView } from '/views/chores.js';
import { renderShoppingView, renderSuppliesView } from '/views/shopping.js';
import { renderCalendarView } from '/views/calendar.js';
import { renderNotesView } from '/views/notes.js';
import { renderHouseView } from '/views/house.js';
import { renderUsView } from '/views/us.js';
import { renderSettingsView } from '/views/settings.js';

const root = document.getElementById('app');

const state = {
  session: null,
  household: null,
  members: [],
  bootError: null,
  mobileMenuOpen: false,
};
let shellEls = null;
let routeToken = 0;

function escapeNothing() {}

const app = {
  state,
  t,
  get locale() { return getLocale(); },
  api: request,
  navigate,
  setSession,
  refreshHousehold,
  logout,
  reload,
  renderRoute,
  renderShell,
  notify: toast,
  avatar,
  async refreshSession() {
    const session = await api('/auth/session', { csrf: false });
    await acceptSession(session.data);
  },
};

async function request(path, options = {}) {
  try {
    const result = await api(path, options);
    if (state.session?.suspended) {
      state.session.suspended = false;
      updateSuspendedBanner();
    }
    return result;
  } catch (error) {
    if (error?.status === 401) {
      await reload();
      throw error;
    }
    if (error?.status === 402) {
      if (state.session) state.session.suspended = true;
      updateSuspendedBanner();
    }
    throw error;
  }
}

async function acceptSession(data) {
  state.session = {
    setupRequired: Boolean(data.setupRequired),
    user: data.user || null,
    csrfToken: data.csrfToken || '',
    bootstrapEnabled: Boolean(data.bootstrapEnabled),
    suspended: Boolean(data.suspended),
  };
  setCsrfToken(state.session.csrfToken);
  state.household = data.household || null;
  state.members = data.household?.members || [];
}

function setSession(data) {
  // Mutations return a fresh session payload from setup/login/join/bootstrap.
  state.session = {
    setupRequired: false,
    user: data.user || null,
    csrfToken: data.csrfToken || state.session?.csrfToken || '',
    bootstrapEnabled: data.bootstrapEnabled ?? state.session?.bootstrapEnabled ?? false,
    suspended: Boolean(data.suspended),
  };
  setCsrfToken(state.session.csrfToken);
  state.household = data.household || null;
  state.members = state.household?.members || [];
  render();
}

async function reload() {
  try {
    const session = await api('/auth/session', { csrf: false });
    await acceptSession(session.data);
    state.bootError = null;
  } catch (error) {
    state.bootError = error.message || 'Roost could not reach the server.';
  }
  render();
}

async function refreshHousehold() {
  if (!state.session?.user) return;
  const result = await request('/household');
  state.household = result.data;
  state.members = result.data.members || [];
  renderShell();
  renderRoute();
}

async function logout() {
  try { await request('/auth/logout', { method: 'POST', body: {} }); } catch { /* clear anyway */ }
  await reload();
}

function enabledModules() {
  return new Set(state.household?.enabled_modules || []);
}

function navModel() {
  const enabled = enabledModules();
  const exists = (key) => enabled.has(key);
  const items = [];
  if (exists('dashboard')) items.push({ href: '/', key: 'dashboard', label: t('nav.home'), icon: 'home', section: 'home' });
  if (exists('money')) items.push({ href: '/money', key: 'money', label: t('nav.money'), icon: 'wallet', section: 'household' });
  if (exists('chores')) items.push({ href: '/chores', key: 'chores', label: t('nav.chores'), icon: 'checkCircle', section: 'household' });
  if (exists('shopping')) items.push({ href: '/shopping', key: 'shopping', label: t('nav.shopping'), icon: 'cart', section: 'household' });
  if (exists('supplies')) items.push({ href: '/supplies', key: 'supplies', label: t('nav.supplies'), icon: 'package', section: 'household' });
  if (exists('calendar')) items.push({ href: '/calendar', key: 'calendar', label: t('nav.calendar'), icon: 'calendar', section: 'household' });
  if (exists('notes')) items.push({ href: '/notes', key: 'notes', label: t('nav.notes'), icon: 'note', section: 'household' });
  if (exists('house')) items.push({ href: '/house', key: 'house', label: t('nav.house'), icon: 'house', section: 'household' });
  const relationship = [
    { key: 'dates', href: '/us/dates', label: t('nav.dates'), icon: 'calendar' },
    { key: 'journal', href: '/us/journal', label: t('nav.journal'), icon: 'book' },
    { key: 'memories', href: '/us/memories', label: t('nav.memories'), icon: 'sparkles' },
    { key: 'ideas', href: '/us/ideas', label: t('nav.ideas'), icon: 'flag' },
    { key: 'goals', href: '/us/goals', label: t('nav.goals'), icon: 'target' },
    { key: 'checkins', href: '/us/checkin', label: t('nav.checkin'), icon: 'checkCircle' },
  ].filter((item) => exists(item.key));
  if (relationship.length) {
    items.push({ href: '/us', key: 'us', label: t('nav.us'), icon: 'heart', section: 'relationship', children: relationship });
  }
  return items;
}

function navList({ mobile = false } = {}) {
  const list = h('nav', { class: 'nav', 'aria-label': 'Main navigation' });
  const sections = [
    ['home', 'nav.home'],
    ['household', 'nav.household'],
    ['relationship', 'nav.relationship'],
  ];
  let lastSection = null;
  for (const group of sections) {
    const entries = navModel().filter((item) => item.section === group[0]);
    if (!entries.length) continue;
    if (entries.some((item) => item.section !== 'home')) {
      list.appendChild(h('p', { class: 'nav__section' }, t(group[1])));
    }
    for (const item of entries) {
      list.appendChild(navLink(item));
      if (item.key === 'us' && item.children) {
        for (const child of item.children) {
          list.appendChild(navLink({ ...child, sub: true }));
        }
      }
    }
  }
  list.appendChild(h('div', { class: 'rail__foot' },
    h('a', { class: 'nav__item', href: '/settings', 'data-nav-href': '/settings' }, icon('settings', 18), h('span', {}, t('nav.settings'))),
    mobile ? null : h('div', { class: 'rail__user' },
      avatar(state.session.user?.display_name, state.session.user?.avatar_color),
      h('span', {}, state.session.user?.display_name || '')),
    h('button', { type: 'button', class: 'nav__item', onclick: logout }, icon('logout', 18), h('span', {}, 'Sign out'))));
  return list;
}

function navLink(item) {
  const active = isActiveHref(item.href);
  return h('a', {
    class: ['nav__item', item.sub ? 'nav__item--sub' : ''],
    href: item.href,
    'data-nav-href': item.href,
    'aria-current': active ? 'page' : null,
    onclick: () => closeDrawer(),
  }, icon(item.icon, item.sub ? 16 : 18), h('span', {}, item.label));
}

function isActiveHref(href) {
  const path = location.pathname;
  if (href === '/') return path === '/';
  if (href === '/us') return path === '/us';
  if (href === '/money') return path.startsWith('/money');
  if (href === '/us/dates') return path === '/us/dates';
  return path === href || path.startsWith(`${href}/`);
}

function syncActiveNav() {
  document.querySelectorAll('[data-nav-href]').forEach((node) => {
    const href = node.getAttribute('data-nav-href');
    if (isActiveHref(href)) node.setAttribute('aria-current', 'page');
    else node.removeAttribute('aria-current');
  });
}

function brandBlock() {
  return h('a', { class: 'brand', href: '/' },
    h('img', { class: 'brand__mark', src: '/icons/icon.svg', alt: '', width: 36, height: 36 }),
    h('span', { class: 'brand__name' }, t('brand.name')));
}

function householdChip() {
  return h('div', { class: 'household-chip' },
    h('p', { class: 'household-chip__name' }, state.household?.name || 'Our home'),
    h('p', { class: 'household-chip__mode' }, t(state.household?.mode?.labelKey || 'mode.roommates.label')));
}

function bottomNav() {
  const items = [
    { href: '/', label: t('nav.home'), icon: 'home', show: true },
    { href: '/money', label: t('nav.money'), icon: 'wallet', show: enabledModules().has('money') },
    { href: '/chores', label: t('nav.chores'), icon: 'checkCircle', show: enabledModules().has('chores') },
    { href: '/shopping', label: t('nav.shopping'), icon: 'cart', show: enabledModules().has('shopping') },
  ].filter((item) => item.show);
  const links = items.map((item) => h('a', {
    class: 'bottom-nav__item', href: item.href,
    'aria-current': isActiveHref(item.href) ? 'page' : null,
  }, icon(item.icon, 21), h('span', {}, item.label)));
  const more = h('button', { type: 'button', class: 'bottom-nav__item', 'aria-label': t('nav.more'), onclick: openDrawer },
    icon('menu', 21), h('span', {}, t('nav.more')));
  const nav = h('nav', { class: 'bottom-nav', 'aria-label': 'Main navigation' });
  while (links.length < 4) links.push(h('span', { class: 'bottom-nav__item', 'aria-hidden': 'true' }));
  nav.append(...links.slice(0, 4), more);
  return nav;
}

function updateSuspendedBanner() {
  if (!shellEls?.main) return;
  const existing = shellEls.main.querySelector('[data-suspended-banner]');
  if (state.session?.suspended) {
    if (existing) return;
    const banner = h('div', { class: 'banner', role: 'status', 'data-suspended-banner': 'true' },
      icon('alert', 20),
      h('div', { class: 'banner__body' },
        h('strong', {}, 'Read-only for now. '),
        'Your subscription needs attention. You can still read and export everything; changes will work again once billing is active.'));
    shellEls.main.prepend(banner);
  } else if (existing) existing.remove();
}

function openDrawer() {
  closeDrawer();
  const previous = document.activeElement;
  const backdrop = h('button', { class: 'drawer-backdrop', type: 'button', 'aria-label': 'Close navigation', onclick: closeDrawer });
  const drawer = h('aside', { class: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Navigation' },
    h('div', { class: 'drawer__head' },
      brandBlock(),
      iconButton('Close navigation', { class: 'icon-btn icon-btn--ghost drawer__close', onclick: closeDrawer }, 'x')),
    householdChip(),
    navList({ mobile: true }));
  drawer.id = 'mobile-drawer';
  document.body.append(backdrop, drawer);
  drawer.querySelector('a, button')?.focus();
  const keyHandler = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); closeDrawer(); }
  };
  document.addEventListener('keydown', keyHandler);
  state.mobileMenuOpen = true;
  document.body.dataset.drawer = 'open';
  backdrop.dataset.previousFocus = '';
  window.__roostPreviousFocus = previous;
  window.__roostDrawerKeyHandler = keyHandler;
}

function closeDrawer() {
  const drawer = document.getElementById('mobile-drawer');
  if (!drawer) return;
  drawer.remove();
  document.querySelector('.drawer-backdrop')?.remove();
  if (window.__roostDrawerKeyHandler) {
    document.removeEventListener('keydown', window.__roostDrawerKeyHandler);
    window.__roostDrawerKeyHandler = null;
  }
  state.mobileMenuOpen = false;
  delete document.body.dataset.drawer;
  window.__roostPreviousFocus?.focus?.();
  window.__roostPreviousFocus = null;
}

function renderShell() {
  closeDrawer();
  if (!state.household) state.household = {};
  const rail = h('aside', { class: 'shell__rail', 'aria-label': 'Household navigation' },
    brandBlock(), householdChip(), navList());
  const top = h('header', { class: 'topbar' },
    iconButton('Open navigation', { class: 'icon-btn icon-btn--ghost', onclick: openDrawer }, 'menu'),
    h('div', { class: 'topbar__label' },
      h('span', { class: 'topbar__household' }, state.household?.name || 'Our home'),
      h('span', { class: 'topbar__mode' }, t(state.household?.mode?.labelKey || 'mode.roommates.label'))),
    h('div', { class: 'topbar__actions' },
      h('a', { class: 'icon-btn', href: '/settings', 'aria-label': t('nav.settings') }, icon('settings', 21))));
  const main = h('main', { id: 'main', class: 'shell__main', tabindex: '-1' });
  const content = h('div', { class: 'shell__content' }, top, main, bottomNav());
  const shell = h('div', { class: 'shell' }, rail, content);
  setChildren(root, shell);
  root.removeAttribute('aria-busy');
  shellEls = { shell, rail, main, content };
  updateSuspendedBanner();
}

function routeView(pathname) {
  const enabled = enabledModules();
  const routes = [
    ['/', 'dashboard', renderHomeView],
    ['/money', 'money', renderMoneyView],
    ['/chores', 'chores', renderChoresView],
    ['/shopping', 'shopping', renderShoppingView],
    ['/supplies', 'supplies', renderSuppliesView],
    ['/calendar', 'calendar', renderCalendarView],
    ['/notes', 'notes', renderNotesView],
    ['/house', 'house', renderHouseView],
    ['/us', null, renderUsView],
    ['/settings', null, renderSettingsView],
  ];
  for (const [prefix, moduleKey, view] of routes) {
    const matches = prefix === '/' ? pathname === '/' : (pathname === prefix || pathname.startsWith(`${prefix}/`));
    if (!matches) continue;
    if (moduleKey && !enabled.has(moduleKey)) return { view: (viewCtx) => renderDisabledModule(viewCtx, moduleKey), key: moduleKey };
    return { view, key: moduleKey };
  }
  return { view: renderNotFound };
}

function renderDisabledModule(ctx, key) {
  return h('div', { class: 'empty' },
    h('p', { class: 'empty__title' }, 'This part is switched off'),
    h('p', { class: 'empty__body' }, `${key} is not enabled for this household.`),
    h('a', { class: 'btn', href: '/' }, 'Back home'));
}

function renderNotFound() {
  return h('div', { class: 'empty' },
    h('p', { class: 'empty__title' }, 'That page is not in this house'),
    h('p', { class: 'empty__body' }, 'The address may be old, or the page moved.'),
    h('a', { class: 'btn btn--primary', href: '/' }, 'Back home'));
}

async function renderRoute() {
  if (!state.session?.user) return;
  syncActiveNav();
  if (!shellEls) renderShell();
  const main = shellEls.main;
  const token = ++routeToken;
  updateSuspendedBanner();
  const path = location.pathname;
  const match = routeView(path);
  const viewCtx = { app, state, t, path, routeToken: token, isCurrent: () => token === routeToken };
  const loading = h('div', { class: 'loading-line', role: 'status' }, h('span', {}, 'Loading…'));
  setChildren(main, loading);
  try {
    const node = await match.view(viewCtx);
    if (token !== routeToken || !shellEls) return;
    if (node) setChildren(main, node);
  } catch (error) {
    if (token !== routeToken || !shellEls) return;
    if (error?.name === 'AbortError') return;
    setChildren(main, h('div', { class: 'card' },
      h('p', { class: 'card__eyebrow' }, 'Something went wrong'),
      h('h2', { class: 'card__title' }, 'This page could not open'),
      h('p', { class: 'card__body' }, error?.message || 'Try again in a moment.'),
      h('div', { class: 'cluster' }, h('button', { type: 'button', class: 'btn btn--primary', onclick: () => renderRoute() }, 'Try again'))));
  }
}

function navigate(path, { replace = false } = {}) {
  const target = typeof path === 'string' && path.startsWith('/') ? path : '/';
  if (replace) history.replaceState({}, '', target);
  else if (location.pathname + location.search !== target) history.pushState({}, '', target);
  closeDrawer();
  renderRoute();
  requestAnimationFrame(() => shellEls?.main?.focus({ preventScroll: true }));
}

function renderAuthScreen(node) {
  setChildren(root, node);
  root.removeAttribute('aria-busy');
  shellEls = null;
}

async function renderSetup() {
  try {
    const node = await renderSetupView(app);
    renderAuthScreen(node);
  } catch (error) {
    renderAuthScreen(h('div', { class: 'auth__body' },
      h('div', { class: 'auth__form-wrap' },
        h('h1', { class: 'auth__title' }, 'Roost could not open setup'),
        h('p', { class: 'auth__lede' }, error?.message || 'Reload the page and try again.'))));
  }
}

async function renderLogin() {
  const inviteToken = new URLSearchParams(location.search).get('invite');
  if (inviteToken && location.pathname === '/join') {
    const node = await renderJoinView(app, inviteToken);
    renderAuthScreen(node);
    return;
  }
  const node = await renderLoginView(app);
  renderAuthScreen(node);
}

async function render() {
  if (state.bootError) {
    renderAuthScreen(h('div', { class: 'auth' },
      h('section', { class: 'auth__body' },
        h('div', { class: 'auth__form-wrap' },
          h('p', { class: 'auth__kicker' }, 'Roost'),
          h('h1', { class: 'auth__title' }, 'The door is stuck'),
          h('p', { class: 'auth__lede' }, state.bootError),
          h('button', { type: 'button', class: 'btn btn--primary', onclick: reload }, 'Try again')))));
    return;
  }
  if (state.session?.setupRequired) return renderSetup();
  if (!state.session?.user) return renderLogin();
  if (!state.household) {
    try { await refreshHousehold(); } catch { /* fall through */ }
  }
  renderShell();
  await renderRoute();
}

function wireGlobalEvents() {
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target.closest?.('a[href]');
    if (!anchor) return;
    if (anchor.hasAttribute('download') || anchor.target === '_blank') return;
    const href = anchor.getAttribute('href');
    if (!href || !href.startsWith('/') || href.startsWith('//')) return;
    event.preventDefault();
    navigate(href);
  });
  window.addEventListener('popstate', () => { closeDrawer(); renderRoute(); });
}

async function boot() {
  wireGlobalEvents();
  await initI18n();
  try {
    const session = await api('/auth/session', { csrf: false });
    await acceptSession(session.data);
  } catch (error) {
    state.bootError = error?.message || 'Roost could not reach the server.';
    await render();
    return;
  }
  const params = new URLSearchParams(location.search);
  const bootstrapToken = params.get('bootstrap') || params.get('token');
  if (bootstrapToken && state.session.setupRequired) {
    try {
      const result = await api('/auth/bootstrap', { method: 'POST', body: { token: bootstrapToken }, csrf: false });
      await setSessionFromBootstrap(result);
      history.replaceState({}, '', '/');
    } catch (error) {
      state.bootError = error?.message || 'This bootstrap link could not be used.';
    }
  }
  if (!state.session?.user && state.session?.csrfToken) setCsrfToken(state.session.csrfToken);
  await render();
  if ('serviceWorker' in navigator && !location.hostname.match(/^(localhost|127\.0\.0\.1)$/)) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

async function setSessionFromBootstrap(result) {
  state.session = {
    setupRequired: false,
    user: result.data.user,
    csrfToken: result.data.csrfToken,
    bootstrapEnabled: state.session?.bootstrapEnabled,
    suspended: state.session?.suspended,
  };
  setCsrfToken(state.session.csrfToken);
  state.household = result.data.household;
  state.members = state.household?.members || [];
}

boot().catch((error) => {
  console.error(error);
  setChildren(root, h('div', { class: 'auth__body' },
    h('div', { class: 'auth__form-wrap' },
      h('h1', { class: 'auth__title' }, 'Roost could not start'),
      h('p', { class: 'auth__lede' }, error?.message || 'Try reloading the page.'))));
});

export { app, state, setLocale, routeToken, escapeNothing };
