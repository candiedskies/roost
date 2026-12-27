/** HTTP gateway for Roost Cloud: apex signup page and one subdomain per household. */
import http from 'node:http';
import { accessSync, constants as fsConstants, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, closeDb } from '../db.js';
import { createApp, DEFAULT_PUBLIC_DIR } from '../app.js';
import { HttpError, readBody, safeEqualText, sendEmpty, sendError, sendJson } from '../lib/http.js';
import { billingConfig, createBilling } from './billing.js';
import {
  cloudDataDir, getTenantById, getTenantRow,
  householdDbDir, markTenantActiveIfBootstrapped, normalizeDomain, openControlDb,
  signupTenant, tenantDbPath, validateSlug,
} from './control.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CLOUD_PUBLIC_DIR = path.join(HERE, 'public');
const MAX_CONTROL_BODY = 64 * 1024;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const SIGNUP_LIMIT = 12;

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
};

const BRAND_FONTS = new Set([
  'dm-sans-400.ttf', 'dm-sans-500.ttf', 'dm-sans-600.ttf',
  'fraunces-400.ttf', 'fraunces-600.ttf',
]);

export function gatewayConfig(env = process.env) {
  const domain = normalizeDomain(env.ROOST_CLOUD_DOMAIN || 'localhost');
  const configuredScheme = env.ROOST_CLOUD_SCHEME || (domain === 'localhost' || domain === '127.0.0.1' ? 'http' : 'https');
  if (configuredScheme !== 'http' && configuredScheme !== 'https') {
    throw new Error('ROOST_CLOUD_SCHEME must be http or https.');
  }
  const rawPort = env.ROOST_CLOUD_PUBLIC_PORT;
  let publicPort = null;
  if (rawPort !== undefined && rawPort !== '') {
    publicPort = Number(rawPort);
    if (!Number.isInteger(publicPort) || publicPort < 1 || publicPort > 65535) {
      throw new Error('ROOST_CLOUD_PUBLIC_PORT must be a port number between 1 and 65535.');
    }
  }
  return {
    domain, scheme: configuredScheme, publicPort,
    trustProxy: env.ROOST_TRUST_PROXY === '1',
    signupEnabled: env.ROOST_CLOUD_SIGNUP !== '0',
    signupCode: String(env.ROOST_CLOUD_SIGNUP_CODE || '').trim(),
    operator: String(env.ROOST_CLOUD_OPERATOR || '').trim(),
    contactEmail: String(env.ROOST_CLOUD_CONTACT_EMAIL || '').trim(),
    jurisdiction: String(env.ROOST_CLOUD_JURISDICTION || '').trim(),
  };
}

function requestHostname(req, trustProxy) {
  let raw = trustProxy ? String(req.headers['x-forwarded-host'] || '').split(',')[0].trim() : '';
  if (!raw) raw = String(req.headers.host || '');
  raw = raw.trim().toLowerCase();
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    raw = end >= 0 ? raw.slice(0, end + 1) : raw;
  } else {
    raw = raw.replace(/:\d+$/, '');
  }
  return raw.replace(/\.$/, '');
}

function hostRoute(host, domain) {
  if (!host || host === domain || host === `www.${domain}`) return { kind: 'apex' };
  const suffix = `.${domain}`;
  if (!host.endsWith(suffix)) return { kind: 'apex' };
  const slug = host.slice(0, -suffix.length);
  if (!slug || slug.includes('.')) return { kind: 'invalid' };
  try { return { kind: 'tenant', slug: validateSlug(slug) }; } catch { return { kind: 'invalid' }; }
}

function clientAddress(req, trustProxy) {
  if (trustProxy) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket?.remoteAddress || 'local';
}

function createRateLimiter() {
  const buckets = new Map();
  return (key, limit, windowMs) => {
    const now = Date.now();
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (bucket.count >= limit) return false;
    bucket.count += 1;
    return true;
  };
}

function sendFile(res, file, cache = 'no-cache') {
  const data = readFileSync(file);
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': data.length,
    'Cache-Control': cache,
  });
  res.end(data);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function sendTemplate(res, file, values, cache = 'no-cache') {
  const source = readFileSync(file, 'utf8');
  const rendered = source.replace(/\{\{([a-z_]+)\}\}/g, (match, key) => (
    Object.prototype.hasOwnProperty.call(values, key) ? escapeHtml(values[key]) : match
  ));
  const data = Buffer.from(rendered, 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': data.length,
    'Cache-Control': cache,
  });
  res.end(data);
}

function readRawBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new HttpError(413, 'Request body is too large.', 'too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function notFoundTenant(res, wantsJson) {
  if (wantsJson) {
    return sendJson(res, 404, { error: 'No household lives at that address.', code: 'tenant_not_found' });
  }
  const body = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Household not found · Roost</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f2e8d5;color:#29241b;font:1rem/1.6 system-ui,sans-serif}main{max-width:28rem;padding:2rem;text-align:center}h1{font:600 2rem/1.15 Georgia,serif}p{color:#655a47}a{color:#8e3c2b}</style></head><body><main><h1>No household here</h1><p>That address may have moved, or a character is off. Ask for a fresh link, or make a new home on Roost Cloud.</p><p><a href="/">Go to Roost</a></p></main></body></html>';
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'self'; form-action 'self'");
  res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}

export function createCloudGateway({
  dataDir = cloudDataDir(),
  domain = undefined,
  scheme = undefined,
  publicPort = undefined,
  trustProxy = undefined,
  publicDir = CLOUD_PUBLIC_DIR,
  appPublicDir = DEFAULT_PUBLIC_DIR,
  billing = undefined,
  signupCode = undefined,
  operator = undefined,
  contactEmail = undefined,
  jurisdiction = undefined,
} = {}) {
  const envConfig = gatewayConfig(process.env);
  const resolvedDomain = normalizeDomain(domain ?? envConfig.domain);
  const resolvedScheme = scheme ?? (domain !== undefined
    ? (resolvedDomain === 'localhost' || resolvedDomain === '127.0.0.1' ? 'http' : 'https')
    : envConfig.scheme);
  if (resolvedScheme !== 'http' && resolvedScheme !== 'https') {
    throw new Error('Roost Cloud scheme must be http or https.');
  }
  let resolvedPort = publicPort === undefined ? envConfig.publicPort : publicPort;
  if (resolvedPort === '' || resolvedPort === undefined) resolvedPort = null;
  if (resolvedPort !== null) {
    resolvedPort = Number(resolvedPort);
    if (!Number.isInteger(resolvedPort) || resolvedPort < 1 || resolvedPort > 65535) {
      throw new Error('Roost Cloud public port must be between 1 and 65535.');
    }
  }
  const config = {
    domain: resolvedDomain,
    scheme: resolvedScheme,
    publicPort: resolvedPort,
    trustProxy: trustProxy === undefined ? envConfig.trustProxy : Boolean(trustProxy),
    signupEnabled: envConfig.signupEnabled,
    signupCode: signupCode === undefined ? envConfig.signupCode : String(signupCode || '').trim(),
    operator: operator === undefined ? envConfig.operator : String(operator || '').trim(),
    contactEmail: contactEmail === undefined ? envConfig.contactEmail : String(contactEmail || '').trim(),
    jurisdiction: jurisdiction === undefined ? envConfig.jurisdiction : String(jurisdiction || '').trim(),
  };
  const controlDb = openControlDb(dataDir);
  const billingService = createBilling({
    controlDb,
    config: { ...billingConfig(process.env), ...(billing?.config || {}) },
    domain: config.domain,
    scheme: config.scheme,
    publicPort: config.publicPort,
    apiBase: billing?.apiBase,
    fetchImpl: billing?.fetchImpl,
    now: billing?.now,
  });
  const apps = new Map();
  const allowSignup = createRateLimiter();
  const cloudPageRoot = path.resolve(publicDir);
  const appPublicRoot = path.resolve(appPublicDir);

  function tenantApp(row) {
    const existing = apps.get(row.slug);
    if (existing && existing.tenantId === row.id) return existing;
    if (existing) { closeDb(existing.db); apps.delete(row.slug); }
    const dbPath = tenantDbPath(dataDir, row.slug);
    if (!existsSync(dbPath)) throw new HttpError(503, 'This household’s storage is not available yet. Try again shortly.', 'tenant_storage_missing');
    let db;
    try { db = openDb(dbPath); } catch (error) {
      console.error('[Roost Cloud] could not open household database:', error);
      throw new HttpError(503, 'This household could not be opened. Try again shortly.', 'tenant_storage_error');
    }
    const app = createApp({
      db,
      publicDir: appPublicRoot,
      bootstrap: { enabled: true, secret: row.bootstrap_secret },
      setupAllowed: false,
      suspended: () => getTenantById(controlDb, row.id)?.status === 'suspended',
      billing: {
        status: () => billingService.statusFor(getTenantRow(controlDb, row.slug) || row),
        checkout: async (plan) => billingService.createCheckout(getTenantRow(controlDb, row.slug) || row, plan),
        portal: async () => billingService.createPortal(getTenantRow(controlDb, row.slug) || row),
      },
    });
    const entry = { tenantId: row.id, db, app };
    apps.set(row.slug, entry);
    return entry;
  }

  function closeApps() {
    for (const entry of apps.values()) closeDb(entry.db);
    apps.clear();
  }

  async function handleApex(req, res, method, url, ip) {
    const pathname = url.pathname;
    if (method === 'OPTIONS') return sendEmpty(res, 204);
    if (pathname === '/healthz') return sendJson(res, 200, { ok: true, service: 'roost-cloud' });
    if (pathname === '/readyz') {
      let ready = false;
      try {
        ready = Number(controlDb.prepare('SELECT 1 AS ok').get().ok) === 1;
        accessSync(householdDbDir(dataDir), fsConstants.W_OK);
      } catch { ready = false; }
      return sendJson(res, ready ? 200 : 503, { ready, service: 'roost-cloud' });
    }
    if (pathname === '/api/v1/cloud/config' && method === 'GET') {
      return sendJson(res, 200, { data: {
        domain: config.domain, scheme: config.scheme, public_port: config.publicPort, signup_enabled: config.signupEnabled,
        billing_enabled: billingService.enabled, signup_code_required: Boolean(config.signupCode),
      } });
    }
    if (pathname === '/api/v1/cloud/stripe/webhook') {
      if (method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed.', code: 405 });
      const raw = await readRawBody(req);
      const result = await billingService.handleWebhook(raw, req.headers['stripe-signature']);
      return sendJson(res, 200, { received: true, duplicate: result.duplicate, ignored: Boolean(result.ignored) });
    }
    if (pathname === '/api/v1/cloud/signup') {
      if (method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed.', code: 405 });
      if (!config.signupEnabled) {
        throw new HttpError(403, 'New household signup is paused right now.', 'signup_disabled');
      }
      if (!allowSignup(ip, SIGNUP_LIMIT, RATE_WINDOW_MS)) {
        throw new HttpError(429, 'Too many household signups from this address. Try again later.', 'rate_limited');
      }
      const body = await readBody(req, MAX_CONTROL_BODY);
      if (config.signupCode && !safeEqualText(String(body.signup_code || '').trim(), config.signupCode)) {
        throw new HttpError(403, 'Enter the household invite code to create a household.', 'signup_code_invalid', { field: 'signup_code' });
      }
      const created = await signupTenant({
        dataDir, input: body, domain: config.domain, scheme: config.scheme, publicPort: config.publicPort,
      });
      return sendJson(res, 201, { data: created });
    }
    if (method !== 'GET' && method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed.', code: 405 });
    if (pathname === '/' || pathname === '/index.html') {
      return sendFile(res, path.join(cloudPageRoot, 'index.html'));
    }
    if (pathname === '/pricing' || pathname === '/pricing.html') {
      return sendFile(res, path.join(cloudPageRoot, 'pricing.html'));
    }
    if (pathname === '/status' || pathname === '/status.html') {
      return sendFile(res, path.join(cloudPageRoot, 'status.html'));
    }
    if (pathname === '/status.js') return sendFile(res, path.join(cloudPageRoot, 'status.js'));
    const templateValues = {
      operator: config.operator || 'the operator of this Roost Cloud instance',
      contact_email: config.contactEmail || `hello@${config.domain}`,
      jurisdiction: config.jurisdiction || 'the jurisdiction where the operator is established',
      domain: config.domain,
    };
    if (pathname === '/privacy' || pathname === '/privacy.html') {
      return sendTemplate(res, path.join(cloudPageRoot, 'privacy.html'), templateValues);
    }
    if (pathname === '/terms' || pathname === '/terms.html') {
      return sendTemplate(res, path.join(cloudPageRoot, 'terms.html'), templateValues);
    }
    if (pathname === '/cloud.css') return sendFile(res, path.join(cloudPageRoot, 'cloud.css'));
    if (pathname === '/cloud.js') return sendFile(res, path.join(cloudPageRoot, 'cloud.js'));
    const assets = {
      '/assets/icon.svg': path.join(appPublicRoot, 'icons', 'icon.svg'),
    };
    if (assets[pathname] && existsSync(assets[pathname])) return sendFile(res, assets[pathname], 'public, max-age=3600');
    const fontMatch = /^\/assets\/fonts\/([a-z0-9-]+\.ttf)$/.exec(pathname);
    if (fontMatch && BRAND_FONTS.has(fontMatch[1])) {
      const font = path.join(appPublicRoot, 'fonts', fontMatch[1]);
      if (existsSync(font)) return sendFile(res, font, 'public, max-age=86400');
    }
    if (pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Cloud API route not found.', code: 404 });
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }

  async function handleTenant(req, res, method, url, slug) {
    const row = getTenantRow(controlDb, slug);
    if (!row) return notFoundTenant(res, url.pathname.startsWith('/api/'));
    if (!existsSync(tenantDbPath(dataDir, row.slug))) {
      return sendJson(res, 503, { error: 'This household’s storage is not available yet.', code: 'tenant_storage_missing' });
    }
    const entry = tenantApp(row);
    await entry.app(req, res);
    if (row.status === 'pending_bootstrap') {
      try { markTenantActiveIfBootstrapped(controlDb, row.id, entry.db); } catch (error) {
        console.error('[Roost Cloud] could not activate household:', error);
      }
    }
  }

  async function handle(req, res) {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    const url = new URL(req.url || '/', 'http://roost.cloud');
    const method = String(req.method || 'GET').toUpperCase();
    const host = requestHostname(req, config.trustProxy);
    const route = hostRoute(host, config.domain);
    try {
      if (route.kind === 'invalid') return notFoundTenant(res, url.pathname.startsWith('/api/'));
      if (route.kind === 'tenant') return await handleTenant(req, res, method, url, route.slug);
      return await handleApex(req, res, method, url, clientAddress(req, config.trustProxy));
    } catch (error) {
      if (res.headersSent) { try { res.end(); } catch { /* ignore */ } return; }
      return sendError(res, error);
    }
  }

  let closed = false;
  handle.close = () => {
    if (closed) return;
    closed = true;
    closeApps();
    closeDb(controlDb);
  };
  handle.dataDir = dataDir;
  handle.domain = config.domain;
  handle.controlDb = controlDb;
  handle.billing = billingService;
  return handle;
}

export function createCloudHttpServer(options = {}) {
  const gateway = createCloudGateway(options);
  const server = http.createServer((req, res) => {
    gateway(req, res).catch((error) => {
      console.error('[Roost Cloud] unhandled request error:', error);
      if (!res.headersSent) {
        for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      }
      if (!res.writableEnded) res.end(JSON.stringify({ error: 'Something went wrong in Roost Cloud.', code: 500 }));
    });
  });
  server.on('close', () => gateway.close());
  server.cloud = { dataDir: gateway.dataDir, domain: gateway.domain, close: gateway.close, billing: gateway.billing };
  return server;
}
