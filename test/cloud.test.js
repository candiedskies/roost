import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createCloudHttpServer } from '../roost/cloud/gateway.js';
import {
  backupControlDatabase, backupTenant, getTenantRow, openControlDb, restoreTenant, tenantDbPath,
} from '../roost/cloud/control.js';
import { closeDb } from '../roost/db.js';
import { Client, assertStatus, login } from './helpers.js';

const CLOUD_CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'cloud.js');

function cloudCli(dataDir, ...args) {
  return execFileSync(process.execPath, [CLOUD_CLI, ...args, '--data-dir', dataDir], { encoding: 'utf8' });
}

class HostClient extends Client {
  constructor(baseUrl, host) {
    super(baseUrl);
    this.host = host;
  }

  request(method, route, { headers = {}, ...options } = {}) {
    return super.request(method, route, {
      ...options,
      headers: { 'X-Forwarded-Host': this.host, ...headers },
    });
  }
}

function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'roost-cloud-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function startCloud(dataDir, options = {}) {
  const server = createCloudHttpServer({
    dataDir, domain: 'roost.test', scheme: 'http', publicPort: null, trustProxy: true, ...options,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  let closed = false;
  return {
    server,
    baseUrl,
    async close() {
      if (closed) return;
      closed = true;
      await new Promise((resolve) => server.close(resolve));
      server.cloud.close();
    },
  };
}

const baseSignup = {
  slug: 'juniper-flat',
  household_name: 'Juniper Flat',
  mode: 'couple',
  owner_display_name: 'Alex',
  owner_username: 'alex',
  password: 'cloud password 123',
  owner_email: 'alex@example.com',
};

async function signup(baseUrl, input = {}) {
  const client = new Client(baseUrl);
  const response = await client.post('/api/v1/cloud/signup', { body: { ...baseSignup, ...input }, csrf: false });
  return assertStatus(response, 201, 'cloud signup').data;
}

function tenantClient(baseUrl, slug) {
  return new HostClient(baseUrl, `${slug}.roost.test`);
}

async function claim(baseUrl, slug, created, password = baseSignup.password) {
  const client = tenantClient(baseUrl, slug);
  assertStatus(await client.get('/api/v1/auth/session'), 200, 'tenant session');
  const token = new URL(created.bootstrap_url).searchParams.get('bootstrap');
  const boot = await client.post('/api/v1/auth/bootstrap', { body: { token }, csrf: false });
  const data = assertStatus(boot, 200, 'tenant bootstrap').data;
  assert.equal(data.user.username, created.tenant.owner_username);
  assert.equal(data.setupRequired, false);
  return client;
}

function controlRow(dataDir, slug) {
  const db = openControlDb(dataDir);
  try { return getTenantRow(db, slug); } finally { closeDb(db); }
}

test('cloud apex serves signup and provisions one isolated database', async (t) => {
  const dir = tempDir(t);
  const cloud = await startCloud(dir);
  t.after(() => cloud.close());
  const client = new Client(cloud.baseUrl);
  const page = await fetch(`${cloud.baseUrl}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Make room for yours/);
  assert.match(page.headers.get('content-security-policy') || '', /default-src 'self'/);
  assert.equal((await fetch(`${cloud.baseUrl}/cloud.css`)).status, 200);
  assert.equal((await fetch(`${cloud.baseUrl}/cloud.js`)).status, 200);
  assert.equal((await fetch(`${cloud.baseUrl}/assets/icon.svg`)).status, 200);
  assert.equal((await fetch(`${cloud.baseUrl}/assets/fonts/fraunces-600.ttf`)).status, 200);
  const config = assertStatus(await client.get('/api/v1/cloud/config'), 200).data;
  assert.equal(config.domain, 'roost.test');
  assert.equal(config.signup_enabled, true);
  assert.equal((await fetch(`${cloud.baseUrl}/readyz`)).status, 200);
  assert.equal((await fetch(`${cloud.baseUrl}/healthz`)).status, 200);

  const created = await signup(cloud.baseUrl);
  assert.equal(created.tenant.slug, 'juniper-flat');
  assert.equal(created.tenant.status, 'pending_bootstrap');
  assert.equal(created.tenant.bootstrap_secret, undefined);
  assert.match(created.bootstrap_url, /^http:\/\/juniper-flat\.roost\.test\/\?bootstrap=/);
  assert.ok(existsSync(tenantDbPath(dir, 'juniper-flat')));
  assert.equal(controlRow(dir, 'juniper-flat').status, 'pending_bootstrap');

  const pending = tenantClient(cloud.baseUrl, 'juniper-flat');
  const pendingSession = assertStatus(await pending.get('/api/v1/auth/session'), 200).data;
  assert.equal(pendingSession.setupRequired, true);
  assert.equal(pendingSession.bootstrapEnabled, true);
  const setup = await pending.post('/api/v1/auth/setup', { body: {
    household_name: 'Hijack', mode: 'couple', username: 'other', display_name: 'Other', password: 'other password 1',
  } });
  assertStatus(setup, 403, 'cloud setup is bootstrap-only');
  assert.equal(setup.data.code, 'setup_disabled');

  const duplicate = await client.post('/api/v1/cloud/signup', { body: baseSignup, csrf: false });
  assertStatus(duplicate, 409, 'duplicate slug');
  assert.equal(duplicate.data.code, 'slug_taken');
  for (const [input, code] of [
    [{ slug: 'admin' }, 'slug_reserved'],
    [{ slug: 'a' }, 'invalid_slug'],
    [{ slug: 'Not A Slug' }, 'invalid_slug'],
    [{ mode: 'family' }, 'invalid_mode'],
    [{ password: 'short' }, 'invalid_input'],
  ]) {
    const bad = await client.post('/api/v1/cloud/signup', { body: { ...baseSignup, ...input }, csrf: false });
    assertStatus(bad, 400, `invalid signup ${code}`);
    assert.equal(bad.data.code, code);
  }
  const unknown = await tenantClient(cloud.baseUrl, 'nowhere').get('/api/v1/auth/session');
  assertStatus(unknown, 404, 'unknown tenant');
  assert.equal(unknown.data.code, 'tenant_not_found');
});

test('bootstrap tokens are tenant-specific, households stay isolated and survive a restart', async (t) => {
  const dir = tempDir(t);
  let cloud = await startCloud(dir);
  let restarted;
  t.after(async () => {
    await cloud.close();
    if (restarted) await restarted.close();
  });
  const a = await signup(cloud.baseUrl, { slug: 'alder-house', household_name: 'Alder House', owner_username: 'alex' });
  const b = await signup(cloud.baseUrl, { slug: 'birch-house', household_name: 'Birch House', owner_username: 'sam' });
  const tokenA = new URL(a.bootstrap_url).searchParams.get('bootstrap');
  const wrong = tenantClient(cloud.baseUrl, 'birch-house');
  assertStatus(await wrong.get('/api/v1/auth/session'), 200);
  const rejected = await wrong.post('/api/v1/auth/bootstrap', { body: { token: tokenA }, csrf: false });
  assertStatus(rejected, 401, 'token from another household is rejected');
  assert.equal(rejected.data.code, 'bootstrap_invalid');

  const clientA = await claim(cloud.baseUrl, 'alder-house', a);
  const note = assertStatus(await clientA.post('/api/v1/notes', { body: { title: 'Alder only', body: 'Keep this private.' } }), 200, 'A note');
  assert.equal(note.data.title, 'Alder only');
  assert.equal(controlRow(dir, 'alder-house').status, 'active');
  assert.equal(controlRow(dir, 'birch-house').status, 'pending_bootstrap');

  const clientB = await claim(cloud.baseUrl, 'birch-house', b);
  assert.deepEqual(assertStatus(await clientB.get('/api/v1/notes'), 200).data, []);
  assertStatus(await clientB.post('/api/v1/notes', { body: { title: 'Birch only' } }), 200, 'B note');
  const notesA = assertStatus(await clientA.get('/api/v1/notes'), 200).data;
  assert.equal(notesA.length, 1);
  assert.equal(notesA[0].title, 'Alder only');

  assert.notEqual(path.resolve(tenantDbPath(dir, 'alder-house')), path.resolve(tenantDbPath(dir, 'birch-house')));
  await cloud.close();

  restarted = await startCloud(dir);
  const relogin = tenantClient(restarted.baseUrl, 'alder-house');
  const session = await login(relogin, 'alex', baseSignup.password);
  assert.equal(session.data.user.username, 'alex');
  const afterRestart = assertStatus(await relogin.get('/api/v1/notes'), 200).data;
  assert.equal(afterRestart.length, 1);
  assert.equal(afterRestart[0].title, 'Alder only');
  assert.equal(controlRow(dir, 'alder-house').status, 'active');
});

test('suspending a cloud household makes it read-only and resuming restores writes', async (t) => {
  const dir = tempDir(t);
  const cloud = await startCloud(dir);
  t.after(() => cloud.close());
  const created = await signup(cloud.baseUrl, { slug: 'pause-house', household_name: 'Pause House', owner_username: 'owner' });
  const client = await claim(cloud.baseUrl, 'pause-house', created);
  assertStatus(await client.post('/api/v1/notes', { body: { title: 'First' } }), 200, 'note before pause');
  assert.match(cloudCli(dir, 'suspend', 'pause-house', '--reason', 'Payment check'), /now suspended/);
  const blocked = await client.post('/api/v1/notes', { body: { title: 'Blocked' } });
  assertStatus(blocked, 402, 'suspended write');
  assert.equal(blocked.data.code, 'subscription_suspended');
  assertStatus(await client.get('/api/v1/notes'), 200, 'reads while suspended');
  assertStatus(await client.get('/api/v1/household/export'), 200, 'export while suspended');
  const session = assertStatus(await client.get('/api/v1/auth/session'), 200).data;
  assert.equal(session.suspended, true);
  assert.match(cloudCli(dir, 'resume', 'pause-house'), /now active/);
  assertStatus(await client.post('/api/v1/notes', { body: { title: 'After resume' } }), 200, 'writes resume');
  const notes = assertStatus(await client.get('/api/v1/notes'), 200).data;
  assert.equal(notes.length, 2);
  assert.match(cloudCli(dir, 'list'), /pause-house\tactive/);
  assert.match(cloudCli(dir, 'events', 'pause-house'), /tenant\.suspended/);
});

test('cloud signup can be paused without affecting existing household addresses', async (t) => {
  const previous = process.env.ROOST_CLOUD_SIGNUP;
  process.env.ROOST_CLOUD_SIGNUP = '0';
  t.after(() => {
    if (previous === undefined) delete process.env.ROOST_CLOUD_SIGNUP;
    else process.env.ROOST_CLOUD_SIGNUP = previous;
  });
  const dir = tempDir(t);
  const cloud = await startCloud(dir);
  t.after(() => cloud.close());
  const client = new Client(cloud.baseUrl);
  const config = assertStatus(await client.get('/api/v1/cloud/config'), 200).data;
  assert.equal(config.signup_enabled, false);
  const blocked = await client.post('/api/v1/cloud/signup', { body: baseSignup, csrf: false });
  assertStatus(blocked, 403, 'paused signup');
  assert.equal(blocked.data.code, 'signup_disabled');
  const page = await fetch(`${cloud.baseUrl}/`);
  assert.equal(page.status, 200);
});

test('cloud backup restores into a separate data directory and refuses bad snapshots', async (t) => {
  const sourceDir = tempDir(t);
  const restoreDir = tempDir(t);
  const snapshot = path.join(tempDir(t), 'alder-snapshot.db');
  const source = await startCloud(sourceDir);
  t.after(() => source.close());
  const created = await signup(source.baseUrl, { slug: 'alder-house', household_name: 'Alder House', owner_username: 'alex' });
  const client = await claim(source.baseUrl, 'alder-house', created);
  assertStatus(await client.post('/api/v1/notes', { body: { title: 'Before snapshot', body: 'Keep me' } }), 200, 'note before backup');
  backupTenant({ dataDir: sourceDir, slug: 'alder-house', outPath: snapshot });
  assert.ok(readFileSync(snapshot).subarray(0, 15).toString() === 'SQLite format 3');
  const controlSnapshot = path.join(tempDir(t), 'control-snapshot.db');
  backupControlDatabase({ dataDir: sourceDir, outPath: controlSnapshot });
  const controlCopy = new DatabaseSync(controlSnapshot, { readOnly: true });
  try {
    assert.equal(controlCopy.prepare('SELECT slug FROM tenants WHERE slug = ?').get('alder-house').slug, 'alder-house');
  } finally { controlCopy.close(); }
  assertStatus(await client.post('/api/v1/notes', { body: { title: 'After snapshot' } }), 200, 'note after backup');
  assert.equal(assertStatus(await client.get('/api/v1/notes'), 200).data.length, 2);

  const target = await startCloud(restoreDir);
  const replacement = await signup(target.baseUrl, {
    slug: 'restored-home', household_name: 'Restored Home', owner_username: 'alex',
  });
  assert.ok(replacement.bootstrap_url);
  await target.close();

  const garbage = path.join(tempDir(t), 'garbage.db');
  writeFileSync(garbage, 'not a database');
  assert.throws(
    () => restoreTenant({ dataDir: restoreDir, slug: 'restored-home', snapshotPath: garbage }),
    (error) => error.code === 'invalid_snapshot',
  );
  restoreTenant({ dataDir: restoreDir, slug: 'restored-home', snapshotPath: snapshot, actor: 'test' });

  const restored = await startCloud(restoreDir);
  t.after(() => restored.close());
  const restoredClient = tenantClient(restored.baseUrl, 'restored-home');
  assertStatus(await restoredClient.get('/api/v1/auth/session'), 200);
  const loggedIn = await login(restoredClient, 'alex', baseSignup.password);
  assert.equal(loggedIn.data.household.name, 'Alder House');
  const notes = assertStatus(await restoredClient.get('/api/v1/notes'), 200).data;
  assert.equal(notes.length, 1);
  assert.equal(notes[0].title, 'Before snapshot');
  assert.equal(controlRow(restoreDir, 'restored-home').status, 'active');
});

test('optional signup code gates new households without changing existing addresses', async (t) => {
  const dir = tempDir(t);
  const cloud = await startCloud(dir, { signupCode: 'open-sesame' });
  t.after(() => cloud.close());
  const client = new Client(cloud.baseUrl);
  const config = assertStatus(await client.get('/api/v1/cloud/config'), 200).data;
  assert.equal(config.signup_enabled, true);
  assert.equal(config.signup_code_required, true);
  assert.equal(config.signup_code, undefined);
  const missing = await client.post('/api/v1/cloud/signup', { body: baseSignup, csrf: false });
  assertStatus(missing, 403, 'missing signup code');
  assert.equal(missing.data.code, 'signup_code_invalid');
  const wrong = await client.post('/api/v1/cloud/signup', { body: { ...baseSignup, signup_code: 'wrong' }, csrf: false });
  assertStatus(wrong, 403, 'wrong signup code');
  const created = assertStatus(await client.post('/api/v1/cloud/signup', {
    body: { ...baseSignup, signup_code: 'open-sesame' }, csrf: false,
  }), 201, 'signup with code').data;
  assert.equal(created.tenant.slug, 'juniper-flat');
  const claimClient = tenantClient(cloud.baseUrl, 'juniper-flat');
  assertStatus(await claimClient.get('/api/v1/auth/session'), 200, 'existing tenant session still works');
});

test('public pricing, policy and status pages render details safely', async (t) => {
  const dir = tempDir(t);
  const cloud = await startCloud(dir, {
    operator: 'A & B <Homes>', contactEmail: 'privacy@alder.test', jurisdiction: 'England and Wales',
  });
  t.after(() => cloud.close());
  const pricing = await fetch(`${cloud.baseUrl}/pricing`);
  assert.equal(pricing.status, 200);
  const pricingText = await pricing.text();
  assert.match(pricingText, /Self-host/);
  assert.match(pricingText, /Roost Cloud/);
  assert.match(pricingText, /href="\/privacy"/);
  const privacyResponse = await fetch(`${cloud.baseUrl}/privacy`);
  assert.equal(privacyResponse.status, 200);
  const privacyText = await privacyResponse.text();
  assert.match(privacyText, /privacy@alder\.test/);
  assert.match(privacyText, /A &amp; B &lt;Homes&gt;/);
  assert.equal(privacyText.includes('<Homes>'), false);
  assert.equal(privacyText.includes('{{'), false);
  const termsText = await (await fetch(`${cloud.baseUrl}/terms`)).text();
  assert.match(termsText, /England and Wales/);
  assert.match(termsText, /privacy@alder\.test/);
  assert.equal(termsText.includes('{{'), false);
  const status = await fetch(`${cloud.baseUrl}/status`);
  assert.equal(status.status, 200);
  assert.match(await status.text(), /id="status-app"/);
  assert.equal((await fetch(`${cloud.baseUrl}/status.js`)).status, 200);
  assert.match(pricing.headers.get('content-security-policy') || '', /default-src 'self'/);
  const fallback = await startCloud(tempDir(t));
  t.after(() => fallback.close());
  const fallbackPrivacy = await (await fetch(`${fallback.baseUrl}/privacy`)).text();
  assert.match(fallbackPrivacy, /the operator of this Roost Cloud instance/);
  assert.match(fallbackPrivacy, /hello@roost\.test/);
});
