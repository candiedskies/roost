import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readEnvFile, updateCloud } from '../scripts/update-cloud.js';

function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'roost-update-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function composeFixture(dir, envText) {
  writeFileSync(path.join(dir, 'docker-compose.cloud.yml'), 'services: {}\n');
  writeFileSync(path.join(dir, '.env.cloud'), envText);
}

test('readEnvFile handles comments, quotes and exports without executing values', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, '.env.cloud');
  writeFileSync(file, [
    '# comment',
    'ROOST_CLOUD_DOMAIN=roost.test',
    'export ROOST_CLOUD_HTTP_PORT="8081"',
    "STRIPE_SECRET_KEY='sk_test_x'",
    'EMPTY=',
  ].join('\n'));
  assert.deepEqual(readEnvFile(file), {
    ROOST_CLOUD_DOMAIN: 'roost.test',
    ROOST_CLOUD_HTTP_PORT: '8081',
    STRIPE_SECRET_KEY: 'sk_test_x',
    EMPTY: '',
  });
  assert.deepEqual(readEnvFile(path.join(dir, 'missing')), {});
});

test('cloud update backs up, rebuilds, restarts and checks the apex and every household', async (t) => {
  const dir = tempDir(t);
  const seenHosts = [];
  const server = http.createServer((req, res) => {
    seenHosts.push(req.headers.host);
    const ready = req.url === '/readyz';
    res.writeHead(ready ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(ready ? { ready: true, service: 'roost-cloud' } : {}));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  composeFixture(dir, `ROOST_CLOUD_DOMAIN=roost.test\nROOST_CLOUD_HTTP_PORT=${server.address().port}\n`);
  const calls = [];
  const run = (args) => {
    calls.push(args);
    if (args.includes('list')) {
      return 'alder-house\tactive\troommates\tAlder House\t2026-01-01T00:00:00Z\n';
    }
    if (args.includes('maintenance')) return 'Maintenance OK: backup-1 (1 household(s), 0 pruned).\n';
    return '';
  };
  const result = await updateCloud({ cwd: dir, run, log() {} });
  assert.deepEqual(result, { ok: true, tenants: 1, port: server.address().port });
  assert.equal(calls[0].includes('compose'), true);
  assert.equal(calls[0].some((part) => part === 'maintenance'), true);
  assert.equal(calls[1].some((part) => part === 'build'), true);
  assert.equal(calls[2].some((part) => part === '--wait'), true);
  assert.equal(calls[3].some((part) => part === 'list'), true);
  assert.deepEqual(seenHosts, ['roost.test', 'alder-house.roost.test']);
});

test('cloud update aborts before rebuilding when the backup fails, and reports unhealthy tenants', async (t) => {
  const dir = tempDir(t);
  const server = http.createServer((req, res) => {
    const ready = req.headers.host === 'roost.test';
    res.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ready }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  composeFixture(dir, `ROOST_CLOUD_DOMAIN=roost.test\nROOST_CLOUD_HTTP_PORT=${server.address().port}\n`);

  let built = false;
  await assert.rejects(updateCloud({
    cwd: dir,
    run: (args) => {
      if (args.some((part) => part === 'maintenance')) throw new Error('backup failed');
      if (args.some((part) => part === 'build')) built = true;
      return '';
    },
    log() {},
  }), /backup failed/);
  assert.equal(built, false);

  await assert.rejects(updateCloud({
    cwd: dir,
    run: (args) => {
      if (args.includes('list')) return 'broken-house\tactive\tcouple\tBroken House\t2026-01-01T00:00:00Z\n';
      return '';
    },
    log() {},
  }), /broken-house\.roost\.test did not become ready/);

  await assert.rejects(updateCloud({ cwd: dir, envFile: 'missing.env', run: () => '', log() {} }), /Environment file not found/);
});
