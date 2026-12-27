/** Roost HTTP application: tiny router, JSON API, static PWA and security headers. */
import http from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError, clientIp, readBody, sendError, sendJson, sendEmpty } from './lib/http.js';
import { nowIso, todayUtc } from './lib/dates.js';
import { modeRules } from './mode.js';
import { withTx } from './db.js';
import { isSuspended, memberForRequest, requireCsrf } from './auth.js';
import { registerAuthRoutes } from './features/auth.js';
import { registerHouseholdRoutes } from './features/household.js';
import { registerMoneyRoutes } from './features/money.js';
import { registerChoresRoutes } from './features/chores.js';
import { registerHomeRoutes } from './features/home.js';
import { registerCalendarRoutes } from './features/calendar.js';
import { registerNotesRoutes } from './features/notes.js';
import { registerRelationshipRoutes } from './features/relationship.js';
import { registerDashboardRoutes } from './features/dashboard.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PUBLIC_DIR = path.join(HERE, 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

function compilePattern(pattern) {
  const keys = [];
  const parts = pattern.split('/').filter((part) => part.length > 0).map((part) => {
    if (part.startsWith(':')) {
      keys.push(part.slice(1));
      return '([^/]+)';
    }
    return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  });
  return { regex: new RegExp(`^/${parts.join('/')}/?$`), keys };
}

function decodeParam(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

export function createRouter() {
  const routes = [];
  function add(method, pattern, handler) {
    const compiled = compilePattern(pattern);
    routes.push({ method, pattern, handler, ...compiled });
  }
  const router = {
    get: (pattern, handler) => add('GET', pattern, handler),
    post: (pattern, handler) => add('POST', pattern, handler),
    put: (pattern, handler) => add('PUT', pattern, handler),
    patch: (pattern, handler) => add('PATCH', pattern, handler),
    delete: (pattern, handler) => add('DELETE', pattern, handler),
    match(method, pathname) {
      for (const route of routes) {
        if (route.method !== method) continue;
        const m = route.regex.exec(pathname);
        if (!m) continue;
        const params = {};
        route.keys.forEach((key, index) => { params[key] = decodeParam(m[index + 1]); });
        return { route, params };
      }
      return null;
    },
  };
  return router;
}

function queryObject(url) {
  const out = {};
  for (const [key, value] of url.searchParams.entries()) out[key] = value;
  return out;
}

function rateLimiter() {
  const buckets = new Map();
  let lastPrune = Date.now();
  return function rateLimit(key, limit, windowMs) {
    const now = Date.now();
    if (now - lastPrune > 60_000) {
      for (const [bucketKey, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(bucketKey);
      }
      lastPrune = now;
    }
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return { ok: true, remaining: limit - 1, resetAt: now + windowMs };
    }
    bucket.count += 1;
    return { ok: bucket.count <= limit, remaining: Math.max(0, limit - bucket.count), resetAt: bucket.resetAt };
  };
}

function createContext({ req, res, url, params, body, db, user, rules, schemaVersion, limit, ip, now, today, suspended, bootstrap, setupAllowed, billing }) {
  return {
    req, res, url, params, query: queryObject(url), body, db, user, rules, schemaVersion, ip, now, today,
    rateLimit: limit, suspended, bootstrap, setupAllowed, billing,
    withTx: (fn) => withTx(db, fn),
  };
}

function serveStatic(req, res, publicDir, pathname) {
  let relative = pathname === '/' ? '/index.html' : pathname;
  try { relative = decodeURIComponent(relative); } catch { return false; }
  if (relative.includes('\0')) return false;
  const safe = path.normalize(relative).replace(/^(\.\.(\/|\\|$))+/, '');
  let file = path.resolve(publicDir, `.${safe.startsWith('/') ? safe : `/${safe}`}`);
  if (!file.startsWith(`${path.resolve(publicDir)}${path.sep}`) && file !== path.resolve(publicDir)) return false;
  if (!existsSync(file) || !statSync(file).isFile()) {
    // SPA fallback for client-side routes, but never for a missing asset-like path.
    if (path.extname(relative)) return false;
    file = path.join(publicDir, 'index.html');
    if (!existsSync(file)) return false;
  }
  const ext = path.extname(file).toLowerCase();
  const data = readFileSync(file);
  const cache = ext === '.html' ? 'no-cache' : 'public, max-age=3600';
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': data.length,
    'Cache-Control': cache,
    ...SECURITY_HEADERS,
  });
  res.end(data);
  return true;
}

export function createApp({
  db,
  publicDir = DEFAULT_PUBLIC_DIR,
  suspended = undefined,
  bootstrap = undefined,
  setupAllowed = true,
  billing = undefined,
} = {}) {
  if (!db) throw new Error('createApp needs a database');
  const router = createRouter();
  const limit = rateLimiter();
  registerAuthRoutes(router, { bootstrap, setupAllowed });
  registerHouseholdRoutes(router);
  registerMoneyRoutes(router);
  registerChoresRoutes(router);
  registerHomeRoutes(router);
  registerCalendarRoutes(router);
  registerNotesRoutes(router);
  registerRelationshipRoutes(router);
  registerDashboardRoutes(router);

  async function handle(req, res) {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const method = String(req.method || 'GET').toUpperCase();
    const headers = SECURITY_HEADERS;
    if (pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
      res.end(JSON.stringify({ ok: true, service: 'roost' }));
      return;
    }
    if (pathname === '/readyz') {
      let ready = false;
      try { ready = Number(db.prepare('SELECT 1 AS ok').get().ok) === 1; } catch { ready = false; }
      res.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
      res.end(JSON.stringify({ ready, service: 'roost' }));
      return;
    }
    if (!pathname.startsWith('/api/')) {
      if (method !== 'GET' && method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD', ...headers });
        res.end();
        return;
      }
      if (serveStatic(req, res, publicDir, pathname)) return;
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
      res.end('Not found');
      return;
    }
    if (method === 'OPTIONS') return sendEmpty(res, 204, headers);

    const match = router.match(method, pathname);
    if (!match) return sendJson(res, 404, { error: 'API route not found.', code: 404 }, headers);

    try {
      const bootstrapConfig = {
        enabled: bootstrap?.enabled ?? process.env.ROOST_BOOTSTRAP_ENABLED === 'true',
        secret: bootstrap?.secret ?? process.env.ROOST_BOOTSTRAP_SECRET ?? '',
      };
      const suspendedNow = typeof suspended === 'function'
        ? Boolean(suspended())
        : suspended !== undefined ? Boolean(suspended) : isSuspended();
      const isBootstrap = pathname === '/api/v1/auth/bootstrap' && method === 'POST';
      if (method !== 'GET' && method !== 'HEAD' && !isBootstrap) requireCsrf(req);
      if (suspendedNow && method !== 'GET' && method !== 'HEAD' && !isBootstrap && !['/api/v1/auth/login', '/api/v1/auth/logout', '/api/v1/cloud/billing/checkout', '/api/v1/cloud/billing/portal'].includes(pathname)) {
        throw new HttpError(402, 'Your household is read-only until the subscription is active again. Export still works.', 'subscription_suspended');
      }
      const body = method === 'GET' || method === 'HEAD' ? {} : await readBody(req);
      const user = memberForRequest(db, req);
      const household = db.prepare('SELECT mode FROM households WHERE id = 1').get();
      const rules = modeRules(household?.mode);
      const schemaVersion = db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get().v;
      const ctx = createContext({
        req, res, url, params: match.params, body, db, user, rules,
        schemaVersion: Number(schemaVersion), limit, ip: clientIp(req),
        now: nowIso(), today: todayUtc(),
        suspended: suspendedNow, bootstrap: bootstrapConfig, setupAllowed, billing,
      });
      const result = await match.route.handler(ctx);
      if (!res.writableEnded) {
        if (result === undefined || result === null) sendEmpty(res, 204, headers);
        else sendJson(res, 200, result, headers);
      }
    } catch (error) {
      if (res.headersSent) {
        try { res.end(); } catch { /* ignore */ }
        return;
      }
      for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
      sendError(res, error);
    }
  }

  return handle;
}

export function createHttpServer({ db, publicDir = DEFAULT_PUBLIC_DIR } = {}) {
  const app = createApp({ db, publicDir });
  return http.createServer((req, res) => {
    app(req, res).catch((error) => {
      console.error('[Roost] unhandled request error:', error);
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      if (!res.writableEnded) res.end(JSON.stringify({ error: 'Something went wrong on the server.', code: 500 }));
    });
  });
}
