import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { appendFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  backupCloud, backupRoot, pruneBackups, runMaintenance, runRestoreDrill, startMaintenance, verifyBackups,
} from '../roost/cloud/maintenance.js';
import { openControlDb, signupTenant, tenantDbPath } from '../roost/cloud/control.js';
import { closeDb, openDb } from '../roost/db.js';

function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'roost-maintenance-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function seedCloud(dir) {
  for (const [slug, name, user] of [['alder-house', 'Alder House', 'alex'], ['birch-house', 'Birch House', 'sam']]) {
    await signupTenant({
      dataDir: dir,
      domain: 'roost.test', scheme: 'http',
      input: {
        slug, household_name: name, mode: 'roommates',
        owner_username: user, owner_display_name: user.toUpperCase(), password: 'cloud password 123',
      },
    });
    const db = openDb(tenantDbPath(dir, slug));
    try {
      const info = db.prepare(`
        INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, 'test-hash', 'admin')
      `).run(user, user.toUpperCase());
      db.prepare('INSERT INTO notes (title, body, created_by) VALUES (?, ?, ?)')
        .run(`Hello from ${name}`, 'Kept through backup and restore.', Number(info.lastInsertRowid));
    } finally { closeDb(db); }
  }
}

test('cloud maintenance snapshots every database, verifies, prunes and completes a restore drill', async (t) => {
  const dir = tempDir(t);
  const backups = path.join(tempDir(t), 'backups');
  await seedCloud(dir);
  const first = backupCloud({ dataDir: dir, backupDir: backups, at: new Date('2026-01-02T03:04:05Z'), keep: 14 });
  assert.deepEqual(Object.keys(first.manifest.files).sort(), ['alder-house.db', 'birch-house.db', 'control.db']);
  assert.equal(first.manifest.files['alder-house.db'].kind, 'household');
  assert.equal(first.manifest.files['control.db'].kind, 'control');

  const verified = verifyBackups({ backupDir: backups });
  assert.equal(verified.ok, true);
  assert.equal(verified.generations[0].ok, true);
  const drill = runRestoreDrill({ backupDir: backups });
  assert.equal(drill.ok, true);
  assert.equal(drill.households, 2);

  const control = openControlDb(dir);
  try { assert.equal(control.prepare('SELECT COUNT(*) AS n FROM tenants').get().n, 2); } finally { closeDb(control); }

  const second = backupCloud({ dataDir: dir, backupDir: backups, at: new Date('2026-01-03T03:04:05Z'), keep: 1 });
  assert.deepEqual(second.pruned, [first.generation]);
  assert.equal(existsSync(first.path), false);
  assert.ok(existsSync(second.path));
  assert.equal(verifyBackups({ backupDir: backups }).ok, true);

  const pass = await runMaintenance({ dataDir: dir, backupDir: backups, at: new Date('2026-01-04T03:04:05Z'), keep: 1 });
  assert.equal(pass.verified, true);
  assert.equal(pass.households, 2);

  const live = backupCloud({ dataDir: dir, backupDir: backups, at: new Date('2026-01-05T03:04:05Z'), keep: 1 });
  appendFileSync(path.join(live.path, 'alder-house.db'), 'corruption');
  assert.equal(verifyBackups({ backupDir: backups }).ok, false);
  assert.throws(() => runRestoreDrill({ backupDir: backups }), /checksum mismatch|integrity/);
  assert.deepEqual(pruneBackups({ backupDir: backups, keep: 1 }), []);
  assert.equal(backupRoot({ ROOST_CLOUD_BACKUP_DIR: backups }), path.resolve(backups));
});

test('maintenance failures notify the configured webhook without retrying in the background', async (t) => {
  const received = [];
  const hook = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      received.push({ method: req.method, contentType: req.headers['content-type'], body: JSON.parse(body) });
      res.writeHead(204).end();
    });
  });
  await new Promise((resolve) => hook.listen(0, '127.0.0.1', resolve));
  t.after(() => hook.close());
  const webhook = `http://127.0.0.1:${hook.address().port}/alerts`;
  const dir = tempDir(t);
  const backups = path.join(tempDir(t), 'backups');
  const loop = startMaintenance({
    dataDir: path.join(dir, 'missing'), backupDir: backups, webhook,
    everyMinutes: 5, runImmediately: false, log() {},
  });
  t.after(() => loop.stop());
  await loop.run();
  assert.equal(received.length, 1);
  assert.equal(received[0].method, 'POST');
  assert.match(received[0].contentType, /application\/json/);
  assert.equal(received[0].body.service, 'roost-cloud');
  assert.equal(received[0].body.event, 'cloud.maintenance_failed');
  assert.match(received[0].body.message, /control database not found/i);
  assert.equal(JSON.stringify(received[0].body).includes('password'), false);
});
