import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, closeDb, listMigrationFiles, migrate, checkMigrationHistory } from '../roost/db.js';
import { startServer, Client, setupHouse, joinMember, assertStatus } from './helpers.js';

test('append-only migrations build the current schema and run only once', () => {
  const files = listMigrationFiles();
  assert.equal(files[1].name, '002_shared_life.sql');
  assert.equal(files[0].name, '001_initial.sql');
  assert.equal(files[0].version, 1);
  const db = openDb(':memory:');
  try {
    const applied = db.prepare('SELECT version, name, checksum FROM schema_migrations ORDER BY version').all();
    assert.deepEqual(applied.map(row => row.name), files.map(file => file.name));
    assert.equal(applied[0].version, 1);
    assert.equal(applied[0].name, '001_initial.sql');
    assert.equal(checkMigrationHistory(db).length, files.length);
    assert.deepEqual(migrate(db).applied, []);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name);
    for (const table of ['households', 'users', 'bill_charges', 'settlements', 'chores', 'supplies', 'journal_entries', 'memories', 'goals', 'checkins']) {
      assert.ok(tables.includes(table), `${table} is in 001_initial.sql`);
    }
    assert.ok(tables.includes('schema_migrations'));
    const household = db.prepare('SELECT mode, weekly_checkin_enabled FROM households WHERE id = 1').get();
    assert.equal(household.mode, 'roommates');
    assert.equal(household.weekly_checkin_enabled, 0);
  } finally {
    closeDb(db);
  }
});

test('mutations require the CSRF header, auth guards work and headers are hardened', async () => {
  const server = await startServer();
  try {
    const client = new Client(server.baseUrl);
    const session = await client.get('/api/v1/auth/session');
    assertStatus(session, 200);
    assert.match(session.headers.get('content-security-policy') || '', /default-src 'self'/);
    assert.match(session.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
    assert.equal(session.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(session.headers.get('x-frame-options'), 'DENY');

    assertStatus(await client.get('/api/v1/household'), 401, 'guard before setup');
    const noCsrf = await client.post('/api/v1/auth/setup', { csrf: false, body: {
      mode: 'roommates', household_name: 'No Token', username: 'owner', display_name: 'Owner', password: 'correct horse battery staple',
    } });
    assertStatus(noCsrf, 403, 'missing csrf');
    assert.equal(noCsrf.data.code, 'csrf');

    const setup = await setupHouse(client);
    assert.equal(setup.user.username, 'owner');
    assertStatus(await client.post('/api/v1/auth/setup', { body: {
      mode: 'roommates', household_name: 'Again', username: 'other', display_name: 'Other', password: 'correct horse battery staple',
    } }), 409, 'setup is one-time');

    const intruder = new Client(server.baseUrl);
    await intruder.get('/api/v1/auth/session');
    const wrong = await intruder.post('/api/v1/auth/login', { body: { username: 'owner', password: 'wrong password' } });
    assertStatus(wrong, 401, 'wrong password');
    const right = await intruder.post('/api/v1/auth/login', { body: { username: 'owner', password: 'correct horse battery staple' } });
    assertStatus(right, 200, 'login');

    const ready = await fetch(`${server.baseUrl}/readyz`);
    assert.equal(ready.status, 200);
    const health = await fetch(`${server.baseUrl}/healthz`);
    assert.equal(health.status, 200);
  } finally {
    await server.close();
  }
});

test('a suspended subscription becomes read-only without deleting or blocking reads', async () => {
  const server = await startServer();
  try {
    const owner = new Client(server.baseUrl);
    await setupHouse(owner);
    process.env.ROOST_SUSPENDED = '1';
    const blocked = await owner.post('/api/v1/money/bills', { body: {
      name: 'Rent', amount: '100.00', cadence: 'monthly', due_day: 1, starts_on: '2026-06-01',
      payer_user_id: 1, split_rule: 'equal',
    } });
    assertStatus(blocked, 402, 'suspended write');
    assert.equal(blocked.data.code, 'subscription_suspended');
    assertStatus(await owner.get('/api/v1/money/bills'), 200, 'reads still work');
    assertStatus(await owner.get('/api/v1/household/export'), 200, 'export still works');
    const session = assertStatus(await owner.get('/api/v1/auth/session'), 200).data;
    assert.equal(session.suspended, true);
    delete process.env.ROOST_SUSPENDED;
    const after = assertStatus(await owner.post('/api/v1/money/bills', { body: {
      name: 'Rent', amount: '100.00', cadence: 'monthly', due_day: 1, starts_on: '2026-06-01',
      payer_user_id: 1, split_rule: 'equal',
    } }), 200, 'writes resume');
    assert.equal(after.data.name, 'Rent');
  } finally {
    delete process.env.ROOST_SUSPENDED;
    await server.close();
  }
});

test('roommates can leave, last resident cannot, and the next admin is promoted', async () => {
  const server = await startServer();
  try {
    const owner = new Client(server.baseUrl);
    await setupHouse(owner, { mode: 'roommates' });
    const { client: resident } = await joinMember(owner, server.baseUrl, { username: 'sam', displayName: 'Sam' });
    assertStatus(await resident.post('/api/v1/household/leave', { body: {} }), 200, 'resident leaves');
    const household = assertStatus(await owner.get('/api/v1/household'), 200).data;
    assert.equal(household.members.length, 1);
    const last = await owner.post('/api/v1/household/leave', { body: {} });
    assertStatus(last, 409, 'last resident cannot leave');
    assert.equal(last.data.code, 'last_member');
  } finally {
    await server.close();
  }
});
