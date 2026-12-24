import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { listMigrationFiles, migrate } from '../roost/db.js';
import { suggestedPayments } from '../roost/lib/money.js';
import { startServer, Client, setupHouse, joinMember, assertStatus, setMembership } from './helpers.js';

async function household(t, mode) {
  const server = await startServer();
  t.after(() => server.close());
  const owner = new Client(server.baseUrl);
  const first = await setupHouse(owner, { mode });
  const { client: other, joined } = await joinMember(owner, server.baseUrl, { username: 'sam', displayName: 'Sam' });
  return { owner, other, server, a: first.user.id, b: joined.user.id };
}

const data = response => assertStatus(response, 200).data;
const us = '/api/v1/relationship';
const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('migration preserves earlier entries and the original weekly note', () => {
  const db = new DatabaseSync(':memory:');
  try {
    migrate(db, listMigrationFiles().slice(0, 1));
    db.exec(`
      INSERT INTO users (username, display_name, password_hash) VALUES ('alex','Alex','fixture');
      INSERT INTO journal_entries (entry_date, title, created_by) VALUES ('2026-01-01','Hello',1);
      INSERT INTO checkins (week_start, note, created_by) VALUES ('2026-01-05','A good start',1);
    `);
    migrate(db);
    assert.equal(db.prepare('SELECT visibility FROM journal_entries').get().visibility, 'shared');
    assert.equal(db.prepare('SELECT note FROM checkins WHERE created_by = 1').get().note, 'A good start');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
});

test('rotation follows completion, skips a departing assignee and closes stale swaps', async t => {
  const { owner, other, server, a, b } = await household(t, 'roommates');
  const { joined } = await joinMember(owner, server.baseUrl, { username: 'lee', displayName: 'Lee' });
  const path = '/api/v1/chores';
  const chore = data(await owner.post(path, { body: { title: 'Bins', rotating: true } }));
  const current = async () => data(await owner.get(path))[0];
  assert.equal(chore.assigned_user_id, a);
  const swap = data(await owner.post(`${path}/${chore.id}/swaps`, { body: { to_user_id: b } }));
  const complete = () => owner.post(`${path}/${chore.id}/complete`, { body: {} });
  data(await complete());
  assert.equal((await current()).assigned_user_id, b);
  assertStatus(await other.post(`${path}/swaps/${swap.id}/accept`, { body: {} }), 409);
  data(await other.post('/api/v1/household/leave', { body: {} }));
  assert.equal((await current()).assigned_user_id, joined.user.id);
  data(await complete());
  assert.equal((await current()).assigned_user_id, a);
  data(await complete());
  assert.equal((await current()).assigned_user_id, joined.user.id);
  data(await owner.patch(`${path}/${chore.id}`, { body: { rotating: false } }));
  data(await complete());
  assert.equal((await current()).assigned_user_id, joined.user.id);
});

test('exact pairs and cent remainders settle without changing balances', () => {
  const balances = [-500, -250, 250, 301, 199];
  const members = balances.map((net_cents, user_id) => ({ user_id, net_cents }));
  const transfers = suggestedPayments(members);
  assert.equal(transfers.length, 3);
  assert.deepEqual(members.map(m => m.net_cents), balances);
  for (const item of transfers) {
    balances[item.from_user_id] += item.amount_cents;
    balances[item.to_user_id] -= item.amount_cents;
  }
  assert.ok(balances.every(amount => amount === 0));
});

test('equal shares start on the join date; generated charges keep payer and name', async t => {
  const { owner, server, a, b } = await household(t, 'roommates');
  setMembership(server.db, a, { joinedAt: '2026-01-01T00:00:00Z', leftAt: null });
  setMembership(server.db, b, { joinedAt: '2026-01-15T00:00:00Z', leftAt: null });
  const base = '/api/v1/money';
  const bill = async due_day => data(await owner.post(`${base}/bills`, { body: {
    name: `Bill ${due_day}`, amount: '20.00', starts_on: '2026-01-01', due_day, cadence: 'monthly', payer_user_id: a,
  } }));
  await bill(2);
  const late = await bill(20);
  const statement = async () => data(await owner.get(`${base}/statement/2026-01`));
  const first = await statement();
  assert.deepEqual(first.suggested_transfers, [{ from_user_id: b, to_user_id: a, amount_cents: 1000 }]);
  data(await owner.patch(`${base}/bills/${late.id}`, { body: { payer_user_id: b, name: 'New bill' } }));
  assert.deepEqual(await statement(), first);
  data(await owner.post(`${base}/settlements`, { body: { ...first.suggested_transfers[0], period: first.period } }));
  assert.deepEqual((await statement()).suggested_transfers, []);
});

test('only the author can see a private entry, including its photo and export', async t => {
  const { owner, other } = await household(t, 'couple');
  const path = `${us}/journal`;
  const entry = data(await other.post(path, { body: { title: 'Draft', visibility: 'private', photo } }));
  assert.equal(data(await other.get(path))[0].photo, photo);
  assert.deepEqual(data(await owner.get(path)), []);
  const exported = async client => data(await client.get('/api/v1/household/export')).data.journal_entries;
  assert.deepEqual(await exported(owner), []);
  assert.equal((await exported(other))[0].id, entry.id);
  assertStatus(await owner.patch(`${path}/${entry.id}`, { body: { visibility: 'shared' } }), 404);
  assertStatus(await owner.delete(`${path}/${entry.id}`), 404);
  data(await other.patch(`${path}/${entry.id}`, { body: { visibility: 'shared' } }));
  assert.equal(data(await owner.get(path))[0].photo, photo);
  assertStatus(await other.post(path, { body: { title: 'Invalid', visibility: 'public' } }), 400);
});

test('memory photos can be added, retained and cleared; scheduling an idea is atomic', async t => {
  const { owner, other } = await household(t, 'couple');
  const memory = data(await owner.post(`${us}/memories`, { body: { title: 'Picnic', occurred_on: '2022-04-03', photo } }));
  data(await owner.patch(`${us}/memories/${memory.id}`, { body: { title: 'Lake picnic' } }));
  assert.equal(data(await other.get(`${us}/memories`))[0].photo, photo);
  data(await other.patch(`${us}/memories/${memory.id}`, { body: { photo: null } }));
  assert.equal(data(await owner.get(`${us}/memories`))[0].photo, null);
  const idea = data(await owner.post(`${us}/ideas`, { body: { title: 'Skating', notes: 'Bring gloves' } }));
  const schedule = () => other.post(`${us}/ideas/${idea.id}/schedule`, { body: { starts_at: '2030-01-02T10:00:00Z' } });
  const result = data(await schedule());
  assertStatus(await schedule(), 409);
  const events = data(await owner.get('/api/v1/calendar'));
  assert.equal(events.length, 1);
  assert.equal(events[0].id, result.event_id);
  assert.equal(events[0].notes, idea.notes);
  assert.equal(events[0].title, idea.title);
  const linked = data(await owner.get(`${us}/ideas`)).find(item => item.id === idea.id);
  assert.equal(linked.event_id, result.event_id);
  data(await owner.delete(`/api/v1/calendar/${result.event_id}`));
  assert.equal(data(await owner.get(`${us}/ideas`)).find(item => item.id === idea.id).event_id, null);
});

test('weekly replies are editable independently, with personal dashboard status', async t => {
  const { owner, other, b } = await household(t, 'couple');
  data(await owner.patch('/api/v1/household/checkins', { body: { enabled: true } }));
  const post = (client, body) => client.post(`${us}/checkins`, { body });
  const done = async client => data(await client.get('/api/v1/dashboard')).cards.find(card => card.type === 'checkin').done;
  assertStatus(await post(owner, { note: ' ' }), 400);
  data(await post(other, { note: 'Dinner', challenge: 'Time', next_week: 'Walk' }));
  assert.equal(await done(owner), false);
  assert.equal(await done(other), true);
  data(await post(owner, { note: 'Coffee' }));
  data(await post(other, { challenge: 'A long commute' }));
  const entries = data(await owner.get(`${us}/checkins`));
  assert.equal(entries.length, 2);
  assert.deepEqual(data(await other.get(`${us}/checkins`)), entries);
  const reply = entries.find(row => row.created_by === b);
  assert.equal(reply.note, 'Dinner');
  assert.equal(reply.challenge, 'A long commute');
  assert.equal(reply.next_week, 'Walk');
});
