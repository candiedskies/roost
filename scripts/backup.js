#!/usr/bin/env node
/** Make a consistent SQLite backup using VACUUM INTO. */
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { openDb, closeDb, defaultDbPath } from '../roost/db.js';

export function backupDatabase({ dbPath = defaultDbPath(), outPath } = {}) {
  if (!outPath) throw new Error('An output path is required.');
  mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  if (existsSync(outPath)) rmSync(outPath);
  const db = openDb(dbPath);
  try {
    db.exec(`VACUUM INTO '${String(outPath).replaceAll("'", "''")}'`);
  } finally {
    closeDb(db);
  }
  return outPath;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const read = (flag) => {
    const at = args.indexOf(flag);
    return at >= 0 ? args[at + 1] : null;
  };
  const dbPath = read('--db') || defaultDbPath();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const outPath = read('--out') || path.join(process.cwd(), 'backups', `roost-${stamp}.db`);
  backupDatabase({ dbPath, outPath });
  console.log(`Backup written: ${outPath}`);
}
