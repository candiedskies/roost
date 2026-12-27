/** Roost Cloud maintenance: consistent snapshots, verification, pruning and restore drills. */
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { closeDb, openDb } from '../db.js';
import { cloudDataDir, listTenants, openControlDb, restoreTenant } from './control.js';

const GENERATION_RE = /^backup-\d{8}T\d{6}Z-[a-z0-9-]+$/;

export function backupRoot(env = process.env) {
  return path.resolve(env.ROOST_CLOUD_BACKUP_DIR || path.join(cloudDataDir(env), '..', 'backups'));
}

function stamp(at) {
  return at.toISOString().replace(/\.\d{3}Z$/, 'Z').replaceAll(':', '').replaceAll('-', '');
}

function digest(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function writeSnapshot(source, destination, kind) {
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') {
      throw new Error('Source failed SQLite integrity checks.');
    }
    if (kind === 'control') {
      if (!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tenants'").get()) {
        throw new Error('Source is not a Roost Cloud control database.');
      }
    } else if (!db.prepare('SELECT id FROM households WHERE id = 1').get()) {
      throw new Error('Source is not a Roost household database.');
    }
    db.prepare('VACUUM INTO ?').run(destination);
  } finally { db.close(); }
  chmodSync(destination, 0o600);
}

function checkSnapshot(file, kind) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw new Error('integrity check failed');
    if (kind === 'control') {
      if (!db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tenants'").get()) {
        throw new Error('not a control database');
      }
    } else if (!db.prepare('SELECT id FROM households WHERE id = 1').get()) {
      throw new Error('not a Roost household');
    }
  } finally { db.close(); }
}

/** Snapshot the control database and every household into a new, isolated generation. */
export function backupCloud({ dataDir = cloudDataDir(), backupDir = backupRoot(), at = new Date(), keep = 14 } = {}) {
  if (!Number.isInteger(keep) || keep < 1) throw new Error('keep must be at least 1.');
  const controlPath = path.join(dataDir, 'cloud.db');
  if (!existsSync(controlPath)) throw new Error('Cloud control database not found.');
  const controlDb = openControlDb(dataDir);
  let tenants;
  try { tenants = listTenants(controlDb); } finally { closeDb(controlDb); }
  const base = `backup-${stamp(at)}-${randomUUID().slice(0, 8)}`;
  const root = path.resolve(backupDir);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const dir = path.join(root, base);
  mkdirSync(dir, { mode: 0o700 });
  const files = {};
  try {
    writeSnapshot(controlPath, path.join(dir, 'control.db'), 'control');
    checkSnapshot(path.join(dir, 'control.db'), 'control');
    files['control.db'] = { kind: 'control', sha256: digest(path.join(dir, 'control.db')) };
    for (const tenant of tenants) {
      const source = path.join(dataDir, 'households', `${tenant.slug}.db`);
      if (!existsSync(source)) throw new Error(`Household storage missing for ${tenant.slug}.`);
      const name = `${tenant.slug}.db`;
      const target = path.join(dir, name);
      writeSnapshot(source, target, 'household');
      checkSnapshot(target, 'household');
      files[name] = { kind: 'household', slug: tenant.slug, sha256: digest(target) };
    }
    const manifest = { version: 1, created_at: at.toISOString(), generation: base, files };
    writeFileSync(path.join(dir, '.manifest.tmp'), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
    renameSync(path.join(dir, '.manifest.tmp'), path.join(dir, 'manifest.json'));
    return { generation: base, path: dir, manifest, pruned: pruneBackups({ backupDir: root, keep }) };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

function listGenerations(backupDir) {
  const root = path.resolve(backupDir);
  if (!existsSync(root)) return [];
  const generations = [];
  for (const name of readdirSync(root)) {
    if (!GENERATION_RE.test(name)) continue;
    const dir = path.join(root, name);
    const manifestPath = path.join(dir, 'manifest.json');
    if (!existsSync(manifestPath)) continue;
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (manifest?.version !== 1 || manifest.generation !== name || !manifest.files) continue;
      generations.push({ dir, name, manifest, createdAt: Date.parse(manifest.created_at) || 0 });
    } catch { /* incomplete or unrecognised generations never count as backups */ }
  }
  return generations.sort((a, b) => b.createdAt - a.createdAt || b.name.localeCompare(a.name));
}

/** Remove all but the newest complete generations. Never touches other files. */
export function pruneBackups({ backupDir = backupRoot(), keep = 14 } = {}) {
  if (!Number.isInteger(keep) || keep < 1) throw new Error('keep must be at least 1.');
  const root = path.resolve(backupDir);
  const pruned = [];
  for (const generation of listGenerations(root).slice(keep)) {
    const dir = path.resolve(generation.dir);
    if (path.dirname(dir) !== root) continue;
    rmSync(dir, { recursive: true, force: true });
    pruned.push(generation.name);
  }
  return pruned;
}

/** Verify checksums, integrity and migrations using isolated copies. */
export function verifyBackups({ backupDir = backupRoot(), limit = 1 } = {}) {
  const generations = listGenerations(backupDir).slice(0, Math.max(1, Number(limit) || 1));
  const results = generations.map((generation) => {
    const errors = [];
    for (const [name, info] of Object.entries(generation.manifest.files)) {
      if (path.basename(name) !== name || (info.kind !== 'control' && info.kind !== 'household')) {
        errors.push(`${name}: invalid manifest entry`);
        continue;
      }
      const file = path.join(generation.dir, name);
      if (!existsSync(file)) { errors.push(`${name}: missing`); continue; }
      try {
        if (digest(file) !== info.sha256) throw new Error('checksum mismatch');
        checkSnapshot(file, info.kind);
        if (info.kind === 'household') {
          const scratch = path.join(generation.dir, `.verify-${process.pid}-${randomUUID()}`);
          mkdirSync(scratch, { mode: 0o700 });
          const candidate = path.join(scratch, 'candidate.db');
          try {
            copyFileSync(file, candidate);
            closeDb(openDb(candidate));
          } finally { rmSync(scratch, { recursive: true, force: true }); }
        }
      } catch (error) { errors.push(`${name}: ${error.message}`); }
    }
    return { generation: generation.name, created_at: generation.manifest.created_at, ok: errors.length === 0, errors };
  });
  return { checked: results.length, ok: results.length > 0 && results.every((r) => r.ok), generations: results };
}

/** Restore the latest backup into a disposable data directory and prove each household opens. */
export function runRestoreDrill({ backupDir = backupRoot(), dataDir = null } = {}) {
  const verification = verifyBackups({ backupDir, limit: 1 });
  if (!verification.ok) {
    const errors = verification.generations.flatMap((g) => g.errors).join('; ');
    throw new Error(errors || 'No complete backup generation is available.');
  }
  const latest = listGenerations(backupDir)[0];
  if (!latest) throw new Error('No complete backup generation is available.');
  const scratch = dataDir || path.join(path.resolve(backupDir), `.drill-${process.pid}-${randomUUID()}`);
  const ownScratch = !dataDir;
  mkdirSync(path.join(scratch, 'households'), { recursive: true, mode: 0o700 });
  try {
    const control = latest.manifest.files['control.db'];
    if (!control || control.kind !== 'control') throw new Error('Backup has no control database.');
    copyFileSync(path.join(latest.dir, 'control.db'), path.join(scratch, 'cloud.db'));
    chmodSync(path.join(scratch, 'cloud.db'), 0o600);
    const db = openControlDb(scratch);
    let slugs;
    try { slugs = db.prepare('SELECT slug FROM tenants ORDER BY slug').all().map((row) => row.slug); } finally { closeDb(db); }
    for (const slug of slugs) {
      const info = latest.manifest.files[`${slug}.db`];
      if (!info || info.kind !== 'household' || info.slug !== slug) throw new Error(`Backup is missing household ${slug}.`);
      restoreTenant({ dataDir: scratch, slug, snapshotPath: path.join(latest.dir, `${slug}.db`), actor: 'restore-drill' });
      const restored = openDb(path.join(scratch, 'households', `${slug}.db`));
      try {
        if (!restored.prepare('SELECT id FROM households WHERE id = 1').get()) throw new Error(`Restored household ${slug} is unreadable.`);
      } finally { closeDb(restored); }
    }
    return { generation: latest.name, households: slugs.length, ok: true };
  } finally {
    if (ownScratch) rmSync(scratch, { recursive: true, force: true });
  }
}

export async function sendAlert(webhook, event, detail) {
  if (!webhook) return false;
  const response = await fetch(webhook, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ service: 'roost-cloud', event, ...detail, at: new Date().toISOString() }),
  });
  if (!response.ok) throw new Error(`Alert webhook returned ${response.status}.`);
  return true;
}

/** Run one maintenance pass. Failures raise so the caller or alert hook can report them. */
export async function runMaintenance({ dataDir = cloudDataDir(), backupDir = backupRoot(), at = new Date(), keep = 14 } = {}) {
  const backup = backupCloud({ dataDir, backupDir, at, keep });
  const verification = verifyBackups({ backupDir, limit: 1 });
  if (!verification.ok) {
    const failed = verification.generations.flatMap((g) => g.errors).join('; ') || 'latest snapshot failed verification';
    throw new Error(failed);
  }
  return { backup: backup.generation, households: Object.keys(backup.manifest.files).length - 1, verified: true, pruned: backup.pruned.length };
}

export function startMaintenance(options = {}) {
  const everyMinutes = Number(options.everyMinutes ?? process.env.ROOST_CLOUD_MAINTENANCE_MINUTES ?? 1440);
  if (!Number.isFinite(everyMinutes) || everyMinutes < 5) throw new Error('ROOST_CLOUD_MAINTENANCE_MINUTES must be at least 5.');
  const webhook = options.webhook ?? process.env.ROOST_CLOUD_ALERT_WEBHOOK ?? null;
  const log = options.log ?? ((line) => console.log(`[Roost Cloud] ${line}`));
  let running = false;
  let stopped = false;
  let initial = null;
  const run = async () => {
    if (running || stopped) return;
    running = true;
    try {
      const result = await runMaintenance(options);
      log(`backup ${result.backup} verified (${result.households} household(s), ${result.pruned} old generation(s) pruned)`);
    } catch (error) {
      console.error('[Roost Cloud] maintenance failed:', error.message);
      try { await sendAlert(webhook, 'cloud.maintenance_failed', { message: error.message }); }
      catch (alertError) { console.error('[Roost Cloud] alert delivery failed:', alertError.message); }
    } finally { running = false; }
  };
  const timer = setInterval(run, everyMinutes * 60_000);
  timer.unref?.();
  if (options.runImmediately !== false) {
    initial = setTimeout(run, options.startupDelayMs ?? 30_000);
    initial.unref?.();
  }
  return { run, stop() { stopped = true; clearInterval(timer); if (initial) clearTimeout(initial); } };
}
