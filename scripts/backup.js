#!/usr/bin/env node
/** Make a consistent SQLite backup using VACUUM INTO. */
import { closeSync, mkdirSync, openSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { defaultDbPath } from '../roost/db.js';

export function backupDatabase({ dbPath = defaultDbPath(), outPath } = {}) {
  if (!outPath) throw new Error('An output path is required.');
  // A typo in --db must not create a new household or trigger migrations.
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    if (!db.prepare('SELECT id FROM households WHERE id = 1').get()) {
      throw new Error('The source is not a Roost household.');
    }
    mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true, mode: 0o700 });
    // VACUUM INTO accepts an empty file. Reserve it exclusively, even for aliases of the source.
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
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
