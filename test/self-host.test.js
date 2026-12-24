import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../roost/db.js';
import { verifyPassword } from '../roost/lib/password.js';
import { backupDatabase } from '../scripts/backup.js';

function workspace(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'roost test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(script, ...args) {
  const file = fileURLToPath(new URL(`../scripts/${script}.js`, import.meta.url));
  return spawnSync(process.execPath, [file, ...args], { encoding: 'utf8' });
}

for (const mode of ['roommates', 'couple']) {
  test(`${mode}: seed once and reopen a live backup as a household`, async (t) => {
    const dir = workspace(t);
    const source = path.join(dir, 'roost.db');
    const snapshot = path.join(dir, 'backups', "today's snapshot.db");
    const seeded = run('seed-demo', '--mode', mode, '--db', source);
    assert.equal(seeded.status, 0, seeded.stderr);
    const second = run('seed-demo', '--mode', mode, '--db', source);
    assert.notEqual(second.status, 0);
    assert.match(second.stderr, /already has users/);

    const db = openDb(source);
    try {
      db.prepare('UPDATE households SET name = ? WHERE id = 1').run('Snapshot check');
      const backup = run('backup', '--db', source, '--out', snapshot);
      assert.equal(backup.status, 0, backup.stderr);
      db.prepare('UPDATE households SET name = ? WHERE id = 1').run('Later edit');
    } finally {
      db.close();
    }
    assert.ok(existsSync(snapshot));
    const restored = openDb(snapshot);
    try {
      assert.equal(restored.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      const house = restored.prepare('SELECT * FROM households WHERE id = 1').get();
      assert.equal(house.mode, mode);
      assert.equal(house.name, 'Snapshot check');
      const users = restored.prepare('SELECT * FROM users ORDER BY id').all();
      assert.equal(users.length, mode === 'couple' ? 2 : 4);
      assert.equal(users[0].username, 'alex');
      assert.ok(await verifyPassword('roostdemo', users[0].password_hash));
      assert.ok(restored.prepare('SELECT 1 FROM chore_completions').get());
      if (mode === 'couple') assert.ok(restored.prepare('SELECT 1 FROM journal_entries').get());
    } finally {
      restored.close();
    }
  });
}

test('backups never create the source or overwrite an existing file', (t) => {
  const dir = workspace(t);
  const dbPath = path.join(dir, 'roost.db');
  const outPath = path.join(dir, 'copy.db');
  assert.throws(() => backupDatabase({ dbPath, outPath }));
  assert.equal(existsSync(dbPath), false);
  assert.equal(existsSync(outPath), false);
  openDb(dbPath).close();
  assert.throws(() => backupDatabase({ dbPath, outPath: dbPath }), { code: 'EEXIST' });
  backupDatabase({ dbPath, outPath });
  const first = readFileSync(outPath);
  assert.throws(() => backupDatabase({ dbPath, outPath }), { code: 'EEXIST' });
  assert.deepEqual(readFileSync(outPath), first);
});
