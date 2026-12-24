/**
 * Roost database: one SQLite file per household, append-only SQL migrations.
 * Uses Node's built-in node:sqlite so the self-host image needs no native build.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.join(HERE, 'db', 'migrations');
const MIGRATION_FILE_RE = /^(\d{3})_[a-z0-9_]+\.sql$/;

export function defaultDataDir() {
  return process.env.ROOST_DATA_DIR || path.resolve(process.cwd(), 'data');
}

export function defaultDbPath() {
  return process.env.ROOST_DB_PATH || path.join(defaultDataDir(), 'roost.db');
}

export function listMigrationFiles(dir = MIGRATIONS_DIR) {
  const names = readdirSync(dir).filter((name) => MIGRATION_FILE_RE.test(name)).sort();
  const files = names.map((name) => {
    const version = Number(name.match(MIGRATION_FILE_RE)[1]);
    const sql = readFileSync(path.join(dir, name), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    return { version, name, sql, checksum };
  });
  for (let i = 0; i < files.length; i++) {
    if (files[i].version !== i + 1) {
      throw new Error(`Migrations must be contiguous from 001: expected ${String(i + 1).padStart(3, '0')}, found ${files[i].name}`);
    }
  }
  return files;
}

function migrationTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    )
  `);
}

/** Compare applied files with the migration directory and reject edited history. */
export function checkMigrationHistory(db, files = listMigrationFiles()) {
  migrationTable(db);
  const applied = db.prepare('SELECT version, name, checksum FROM schema_migrations ORDER BY version').all();
  const byVersion = new Map(files.map((f) => [f.version, f]));
  for (const row of applied) {
    const file = byVersion.get(row.version);
    if (!file) throw new Error(`Applied migration ${row.version} is missing from disk`);
    if (file.name !== row.name) throw new Error(`Migration ${row.version} was renamed; migrations are append-only`);
    if (file.checksum !== row.checksum) throw new Error(`Migration ${row.version} was edited; migrations are append-only`);
  }
  return applied;
}

export function migrate(db, files = listMigrationFiles()) {
  migrationTable(db);
  checkMigrationHistory(db, files);
  const applied = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r) => Number(r.version)));
  const pending = files.filter((f) => !applied.has(f.version));
  for (const file of pending) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(file.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)').run(file.version, file.name, file.checksum);
      db.exec('COMMIT');
    } catch (error) {
      try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw error;
    }
  }
  return { applied: pending.map((f) => f.version), version: files.length ? files[files.length - 1].version : 0 };
}

export function openDb(dbPath = defaultDbPath(), { memory = false } = {}) {
  if (!memory && dbPath !== ':memory:') mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA busy_timeout = 5000');
  migrate(db);
  return db;
}

export function withTx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw error;
  }
}

export function closeDb(db) {
  try { db.close(); } catch { /* already closed */ }
}

export function databaseExists(dbPath = defaultDbPath()) {
  return dbPath === ':memory:' || existsSync(dbPath);
}
