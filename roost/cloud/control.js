/** Roost Cloud control plane: tenant metadata, provisioning and operator actions. */
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { defaultDataDir, openDb, closeDb } from '../db.js';
import { signBootstrapPayload } from '../auth.js';
import { HttpError, optionalString, requireString } from '../lib/http.js';
import { hashPassword } from '../lib/password.js';
import { backupDatabase } from '../../scripts/backup.js';

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/;
const RESERVED_SLUGS = new Set([
  'www', 'api', 'admin', 'app', 'auth', 'billing', 'support', 'help', 'docs', 'status',
  'signup', 'login', 'mail', 'cdn', 'assets', 'cloud', 'static', 'blog',
]);
const CONTROL_SCHEMA = `
  CREATE TABLE IF NOT EXISTS tenants (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    household_name TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('roommates', 'couple')),
    owner_username TEXT NOT NULL,
    owner_display_name TEXT NOT NULL,
    owner_email TEXT,
    bootstrap_secret TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending_bootstrap'
      CHECK (status IN ('pending_bootstrap', 'active', 'suspended')),
    status_reason TEXT,
    plan TEXT NOT NULL DEFAULT 'beta',
    bootstrapped_at TEXT,
    last_seen_at TEXT,
    stripe_customer_id TEXT,
    stripe_subscription_id TEXT,
    stripe_price_id TEXT,
    subscription_status TEXT,
    current_period_end TEXT,
    cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
    billing_updated_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_tenants_status ON tenants(status);
  CREATE TABLE IF NOT EXISTS cloud_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tenant_id TEXT NOT NULL,
    action TEXT NOT NULL,
    detail TEXT,
    actor TEXT NOT NULL DEFAULT 'system',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_cloud_events_tenant ON cloud_events(tenant_id, id);
  CREATE TABLE IF NOT EXISTS billing_events (
    event_id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    tenant_id TEXT,
    processed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
`;

const BILLING_COLUMNS = [
  ['stripe_customer_id', 'TEXT'],
  ['stripe_subscription_id', 'TEXT'],
  ['stripe_price_id', 'TEXT'],
  ['subscription_status', 'TEXT'],
  ['current_period_end', 'TEXT'],
  ['cancel_at_period_end', 'INTEGER NOT NULL DEFAULT 0'],
  ['billing_updated_at', 'TEXT'],
];

function migrateControlDb(db) {
  const columns = new Set(db.prepare('PRAGMA table_info(tenants)').all().map((column) => column.name));
  for (const [name, definition] of BILLING_COLUMNS) {
    if (!columns.has(name)) db.exec(`ALTER TABLE tenants ADD COLUMN ${name} ${definition}`);
  }
  db.exec('PRAGMA user_version = 1');
}

export function cloudDataDir(env = process.env) {
  return path.resolve(env.ROOST_CLOUD_DATA_DIR || path.join(defaultDataDir(), 'cloud'));
}

export function normalizeDomain(value) {
  const raw = String(value || 'localhost').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/\/.*$/, '');
  const domain = raw.replace(/:\d+$/, '').replace(/\.$/, '');
  if (!domain || !/^[a-z0-9.-]+$/.test(domain) || domain.includes('..')) {
    throw new Error('ROOST_CLOUD_DOMAIN must be a hostname such as roost.example.com.');
  }
  return domain;
}

export function cloudDomain(env = process.env) {
  return normalizeDomain(env.ROOST_CLOUD_DOMAIN || 'localhost');
}

export function householdDbDir(dataDir = cloudDataDir()) {
  return path.join(dataDir, 'households');
}

export function tenantDbPath(dataDir, slug) {
  return path.join(householdDbDir(dataDir), `${slug}.db`);
}

export function openControlDb(dataDir = cloudDataDir()) {
  mkdirSync(householdDbDir(dataDir), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(dataDir, 'cloud.db'));
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec(CONTROL_SCHEMA);
  migrateControlDb(db);
  chmodSync(path.join(dataDir, 'cloud.db'), 0o600);
  return db;
}

export function normalizeSlug(value) {
  return String(value ?? '').trim().toLowerCase();
}

export function validateSlug(value) {
  const slug = normalizeSlug(value);
  if (!SLUG_RE.test(slug)) {
    throw new HttpError(400, 'Choose a household address of 3–30 lowercase letters, numbers or hyphens.', 'invalid_slug', { field: 'slug' });
  }
  if (RESERVED_SLUGS.has(slug)) {
    throw new HttpError(400, 'That household address is reserved. Choose another.', 'slug_reserved', { field: 'slug' });
  }
  return slug;
}

export function publicTenant(row) {
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    household_name: row.household_name,
    mode: row.mode,
    owner_username: row.owner_username,
    owner_display_name: row.owner_display_name,
    owner_email: row.owner_email || null,
    status: row.status,
    status_reason: row.status_reason || null,
    plan: row.plan,
    bootstrapped_at: row.bootstrapped_at || null,
    cancel_at_period_end: Number(row.cancel_at_period_end) === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function tenantUrl(slug, { domain = cloudDomain(), scheme = 'https', publicPort = null } = {}) {
  const port = publicPort === null || publicPort === undefined || publicPort === ''
    ? ''
    : ((scheme === 'https' && String(publicPort) === '443') || (scheme === 'http' && String(publicPort) === '80')
      ? '' : `:${publicPort}`);
  return `${scheme}://${slug}.${domain}${port}`;
}

export function getTenantRow(controlDb, slug) {
  return controlDb.prepare('SELECT * FROM tenants WHERE slug = ?').get(normalizeSlug(slug));
}

export function getTenantById(controlDb, id) {
  return controlDb.prepare('SELECT * FROM tenants WHERE id = ?').get(String(id));
}

export function requireTenantRow(controlDb, slug) {
  const row = getTenantRow(controlDb, slug);
  if (!row) throw new HttpError(404, 'No household lives at that address.', 'tenant_not_found');
  return row;
}

export function listTenants(controlDb) {
  return controlDb.prepare('SELECT * FROM tenants ORDER BY created_at DESC, slug').all().map(publicTenant);
}

export function listEvents(controlDb, tenantId = null, limit = 50) {
  const n = Math.max(1, Math.min(Number(limit) || 50, 500));
  const rows = tenantId
    ? controlDb.prepare('SELECT * FROM cloud_events WHERE tenant_id = ? ORDER BY id DESC LIMIT ?').all(String(tenantId), n)
    : controlDb.prepare('SELECT * FROM cloud_events ORDER BY id DESC LIMIT ?').all(n);
  return rows.map((row) => ({
    id: Number(row.id), tenant_id: row.tenant_id, action: row.action,
    detail: row.detail || null, actor: row.actor, created_at: row.created_at,
  }));
}

function recordEvent(db, tenantId, action, { detail = null, actor = 'system' } = {}) {
  db.prepare('INSERT INTO cloud_events (tenant_id, action, detail, actor) VALUES (?, ?, ?, ?)')
    .run(String(tenantId), action, detail, actor);
}

function removeDbFiles(file) {
  for (const suffix of ['', '-wal', '-shm']) rmSync(`${file}${suffix}`, { force: true });
}

function cleanEmail(value) {
  const email = optionalString(value, 'owner_email', { max: 254 });
  if (!email) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, 'Enter a valid email address.', 'invalid_input', { field: 'owner_email' });
  }
  return email;
}

function validateSignupInput(input, { domain, scheme, publicPort, now }) {
  const slug = validateSlug(input.slug);
  const householdName = requireString(input.household_name, 'household_name', { min: 1, max: 80 });
  const mode = input.mode ?? 'roommates';
  if (mode !== 'roommates' && mode !== 'couple') {
    throw new HttpError(400, 'mode must be roommates or couple.', 'invalid_mode', { field: 'mode' });
  }
  const username = requireString(input.owner_username ?? input.username, 'owner_username', { min: 3, max: 64 });
  if (!/^[a-zA-Z0-9._-]{3,64}$/.test(username)) {
    throw new HttpError(400, 'Username may contain letters, numbers, dots, hyphens and underscores.', 'invalid_input', { field: 'owner_username' });
  }
  const displayName = requireString(input.owner_display_name ?? input.display_name, 'owner_display_name', { min: 1, max: 80 });
  const password = requireString(input.password, 'password', { min: 8, max: 200, trim: false });
  const email = cleanEmail(input.owner_email ?? input.email);
  return { slug, householdName, mode, username, displayName, password, email, domain, scheme, publicPort, now };
}

/** Create tenant metadata and an empty household database. Does not mark it active until bootstrap. */
export async function signupTenant({ dataDir = cloudDataDir(), input, domain = cloudDomain(), scheme = 'https', publicPort = null, now = new Date() } = {}) {
  const fields = validateSignupInput(input || {}, { domain, scheme, publicPort, now });
  const passwordHash = await hashPassword(fields.password);
  const controlDb = openControlDb(dataDir);
  try {
    const file = tenantDbPath(dataDir, fields.slug);
    const nowIso = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
    const id = randomUUID();
    const secret = randomBytes(32).toString('hex');
    let tenant;
    const claimed = controlDb.prepare('SELECT id FROM tenants WHERE slug = ?').get(fields.slug);
    if (claimed || existsSync(file)) {
      throw new HttpError(409, 'That household address is already taken. Choose another.', 'slug_taken', { field: 'slug' });
    }
    controlDb.exec('BEGIN IMMEDIATE');
    try {
      const again = controlDb.prepare('SELECT id FROM tenants WHERE slug = ?').get(fields.slug);
      if (again || existsSync(file)) {
        throw new HttpError(409, 'That household address is already taken. Choose another.', 'slug_taken', { field: 'slug' });
      }
      controlDb.prepare(`
        INSERT INTO tenants (id, slug, household_name, mode, owner_username, owner_display_name, owner_email, bootstrap_secret, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_bootstrap', ?, ?)
      `).run(id, fields.slug, fields.householdName, fields.mode, fields.username, fields.displayName, fields.email, secret, nowIso, nowIso);
      recordEvent(controlDb, id, 'tenant.created', { detail: JSON.stringify({ slug: fields.slug, mode: fields.mode }) });
      controlDb.exec('COMMIT');
    } catch (error) {
      try { controlDb.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw error;
    }
    try {
      const db = openDb(file);
      try { db.exec('SELECT 1'); } finally { closeDb(db); }
      chmodSync(file, 0o600);
    } catch (error) {
      controlDb.prepare('DELETE FROM tenants WHERE id = ?').run(id);
      removeDbFiles(file);
      throw error;
    }
    tenant = getTenantRow(controlDb, fields.slug);
    const expires = Math.floor(now.getTime() / 1000) + 30 * 60;
    const token = signBootstrapPayload({
      jti: randomUUID(),
      exp: expires,
      household: { name: fields.householdName, mode: fields.mode },
      user: { username: fields.username, display_name: fields.displayName, password_hash: passwordHash },
    }, secret);
    return {
      tenant: publicTenant(tenant),
      bootstrap_url: `${tenantUrl(fields.slug, { domain: fields.domain, scheme: fields.scheme, publicPort: fields.publicPort })}/?bootstrap=${encodeURIComponent(token)}`,
      bootstrap_expires_at: new Date(expires * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    };
  } finally {
    closeDb(controlDb);
  }
}

export function markTenantActiveIfBootstrapped(controlDb, tenantId, tenantDb) {
  const row = getTenantById(controlDb, tenantId);
  if (!row || row.status !== 'pending_bootstrap') return false;
  let users = 0;
  try { users = Number(tenantDb.prepare('SELECT COUNT(*) AS n FROM users').get().n); } catch { return false; }
  if (users < 1) return false;
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  controlDb.prepare(`
    UPDATE tenants SET status = 'active', status_reason = NULL, bootstrapped_at = ?, updated_at = ? WHERE id = ?
  `).run(nowIso, nowIso, String(tenantId));
  recordEvent(controlDb, tenantId, 'tenant.activated', { actor: 'tenant' });
  return true;
}

export function setTenantStatus({ dataDir = cloudDataDir(), slug, status, reason = null, actor = 'cli' } = {}) {
  if (!['active', 'suspended'].includes(status)) {
    throw new HttpError(400, 'status must be active or suspended.', 'invalid_status');
  }
  const controlDb = openControlDb(dataDir);
  try {
    const row = requireTenantRow(controlDb, validateSlug(slug));
    if (row.status === 'pending_bootstrap' && status === 'suspended') {
      throw new HttpError(409, 'Only a claimed household can be suspended.', 'tenant_pending');
    }
    if (row.status === 'pending_bootstrap' && status === 'active') {
      throw new HttpError(409, 'A household becomes active when its owner claims the setup link.', 'tenant_pending');
    }
    const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const cleanReason = optionalString(reason, 'reason', { max: 300 });
    controlDb.exec('BEGIN IMMEDIATE');
    try {
      controlDb.prepare(`
        UPDATE tenants SET status = ?, status_reason = ?, updated_at = ? WHERE id = ?
      `).run(status, status === 'suspended' ? cleanReason : null, nowIso, row.id);
      recordEvent(controlDb, row.id, status === 'suspended' ? 'tenant.suspended' : 'tenant.resumed', { detail: cleanReason, actor });
      controlDb.exec('COMMIT');
    } catch (error) {
      try { controlDb.exec('ROLLBACK'); } catch { /* ignore */ }
      throw error;
    }
    return publicTenant(getTenantById(controlDb, row.id));
  } finally {
    closeDb(controlDb);
  }
}

export function requireActiveTenantForData(dataDir, slug) {
  const controlDb = openControlDb(dataDir);
  try { return publicTenant(requireTenantRow(controlDb, validateSlug(slug))); } finally { closeDb(controlDb); }
}

export function backupTenant({ dataDir = cloudDataDir(), slug, outPath } = {}) {
  if (!outPath) throw new Error('An output path is required.');
  const tenant = requireActiveTenantForData(dataDir, slug);
  const dbPath = tenantDbPath(dataDir, tenant.slug);
  if (!existsSync(dbPath)) throw new Error(`Household database not found: ${dbPath}`);
  return backupDatabase({ dbPath, outPath });
}

export function backupControlDatabase({ dataDir = cloudDataDir(), outPath } = {}) {
  if (!outPath) throw new Error('An output path is required.');
  const dbPath = path.join(dataDir, 'cloud.db');
  if (!existsSync(dbPath)) throw new Error(`Control database not found: ${dbPath}`);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    if (!db.prepare('SELECT name FROM sqlite_master WHERE type = ? AND name = ?').get('table', 'tenants')) {
      throw new Error('The source is not a Roost Cloud control database.');
    }
    mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true, mode: 0o700 });
    closeSync(openSync(outPath, 'wx', 0o600));
    try {
      db.prepare('VACUUM INTO ?').run(outPath);
    } catch (error) {
      rmSync(outPath, { force: true });
      throw error;
    }
  } finally {
    db.close();
  }
  return outPath;
}

function validateSnapshot(snapshotPath) {
  const db = new DatabaseSync(snapshotPath, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get().integrity_check;
    if (integrity !== 'ok') throw new HttpError(400, 'The snapshot failed SQLite integrity checks.', 'invalid_snapshot');
    if (!db.prepare('SELECT id FROM households WHERE id = 1').get()) {
      throw new HttpError(400, 'The snapshot is not a Roost household.', 'invalid_snapshot');
    }
  } finally {
    db.close();
  }
}

export function restoreTenant({ dataDir = cloudDataDir(), slug, snapshotPath, actor = 'cli' } = {}) {
  if (!snapshotPath) throw new Error('A snapshot path is required.');
  const source = path.resolve(snapshotPath);
  if (!existsSync(source) || !statSync(source).isFile()) throw new Error(`Snapshot not found: ${source}`);
  const controlDb = openControlDb(dataDir);
  try {
    const row = requireTenantRow(controlDb, validateSlug(slug));
    try { validateSnapshot(source); } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, 'The snapshot is not a readable Roost database.', 'invalid_snapshot');
    }
    const target = tenantDbPath(dataDir, row.slug);
    if (path.resolve(target) === source) throw new HttpError(400, 'Choose a snapshot outside the live household database.', 'invalid_snapshot');
    const temp = `${target}.restore-${randomUUID()}.tmp`;
    copyFileSync(source, temp);
    chmodSync(temp, 0o600);
    try {
      for (const suffix of ['-wal', '-shm']) rmSync(`${target}${suffix}`, { force: true });
      renameSync(temp, target);
      const db = openDb(target);
      closeDb(db);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
    const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    controlDb.prepare('UPDATE tenants SET updated_at = ? WHERE id = ?').run(nowIso, row.id);
    recordEvent(controlDb, row.id, 'tenant.restored', { detail: path.basename(source), actor });
    return publicTenant(getTenantById(controlDb, row.id));
  } finally {
    closeDb(controlDb);
  }
}

export function removeTenant({ dataDir = cloudDataDir(), slug, actor = 'cli' } = {}) {
  const controlDb = openControlDb(dataDir);
  try {
    const row = requireTenantRow(controlDb, validateSlug(slug));
    const file = tenantDbPath(dataDir, row.slug);
    controlDb.exec('BEGIN IMMEDIATE');
    try {
      controlDb.prepare('DELETE FROM tenants WHERE id = ?').run(row.id);
      recordEvent(controlDb, row.id, 'tenant.removed', { detail: row.slug, actor });
      controlDb.exec('COMMIT');
    } catch (error) {
      try { controlDb.exec('ROLLBACK'); } catch { /* ignore */ }
      throw error;
    }
    removeDbFiles(file);
    return publicTenant(row);
  } finally {
    closeDb(controlDb);
  }
}
