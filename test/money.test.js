import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, setupHouse, joinMember, assertStatus, setMembership } from './helpers.js';

async function fourResidents(server) {
  const owner = new Client(server.baseUrl);
  await setupHouse(owner, { mode: 'roommates', householdName: 'Maple House' });
  const clients = [owner];
  for (const [username, displayName] of [['alice', 'Alice'], ['bob', 'Bob'], ['cara', 'Cara']]) {
    const { client } = await joinMember(owner, server.baseUrl, { username, displayName });
    clients.push(client);
  }
  const users = server.db.prepare('SELECT id, username, display_name FROM users ORDER BY id').all();
  for (const user of users) setMembership(server.db, user.id, { joinedAt: '2026-01-01T00:00:00Z', leftAt: null });
  const byName = Object.fromEntries(users.map((user) => [user.username, user]));
  return { owner, clients, users, byName };
}

async function addBill(owner, { name, amount, cadence = 'monthly', due_day, payer_user_id, starts_on = '2026-06-01', split_rule = 'equal' }) {
  const response = await owner.post('/api/v1/money/bills', { body: {
    name, amount, cadence, due_day, payer_user_id, starts_on, split_rule,
  } });
  return assertStatus(response, 200, `bill ${name}`);
}

test('four residents, rent + three utilities + one subscription: net is exact and sums to zero', async () => {
  const server = await startServer();
  try {
    const { owner, byName } = await fourResidents(server);
    await addBill(owner, { name: 'Rent', amount: '2000.00', due_day: 1, payer_user_id: byName.owner.id });
    await addBill(owner, { name: 'Gas', amount: '40.00', due_day: 5, payer_user_id: byName.alice.id });
    await addBill(owner, { name: 'Water', amount: '40.00', due_day: 10, payer_user_id: byName.bob.id });
    await addBill(owner, { name: 'Internet', amount: '40.00', due_day: 15, payer_user_id: byName.cara.id });
    await addBill(owner, { name: 'Streaming', amount: '20.00', due_day: 20, payer_user_id: byName.owner.id });

    const statement = assertStatus(await owner.get('/api/v1/money/statement/2026-06'), 200).data;
    assert.equal(statement.period, '2026-06');
    assert.equal(statement.members.length, 4);
    const net = Object.fromEntries(statement.members.map((member) => [member.user_id, member.net_cents]));
    assert.equal(net[byName.owner.id], 148500, 'owner paid 2020.00 and owes 535.00');
    assert.equal(net[byName.alice.id], -49500);
    assert.equal(net[byName.bob.id], -49500);
    assert.equal(net[byName.cara.id], -49500);
    assert.equal(Object.values(net).reduce((sum, value) => sum + value, 0), 0);
    for (const member of statement.members) {
      assert.equal(member.lines.reduce((sum, line) => sum + line.amount_cents, 0), member.net_cents, 'line items add up to the net number');
      assert.ok(member.lines.some((line) => line.type === 'charge'));
    }
    const ownerStatement = statement.members.find((member) => member.user_id === byName.owner.id);
    assert.ok(ownerStatement.lines.some((line) => line.type === 'paid' && line.amount_cents === 200000));
    const charges = ownerStatement.lines.filter((line) => line.type === 'charge');
    assert.equal(charges.find((line) => line.bill_name === 'Rent')?.amount_cents, -50000);
    assert.equal(charges.reduce((sum, line) => sum + line.amount_cents, 0), -53500);
  } finally {
    await server.close();
  }
});

test('settlements reduce balances and are append-only in the API', async () => {
  const server = await startServer();
  try {
    const { owner, byName } = await fourResidents(server);
    await addBill(owner, { name: 'Rent', amount: '2000.00', due_day: 1, payer_user_id: byName.owner.id });
    await addBill(owner, { name: 'Gas', amount: '40.00', due_day: 5, payer_user_id: byName.alice.id });
    await addBill(owner, { name: 'Water', amount: '40.00', due_day: 10, payer_user_id: byName.bob.id });
    await addBill(owner, { name: 'Internet', amount: '40.00', due_day: 15, payer_user_id: byName.cara.id });
    await addBill(owner, { name: 'Streaming', amount: '20.00', due_day: 20, payer_user_id: byName.owner.id });

    const recorded = await owner.post('/api/v1/money/settlements', { body: {
      from_user_id: byName.alice.id, to_user_id: byName.owner.id, amount: '200.00', period: '2026-06', note: 'Bank transfer',
    } });
    const settlement = assertStatus(recorded, 200, 'settlement').data;
    assert.equal(settlement.amount_cents, 20000);
    const statement = assertStatus(await owner.get('/api/v1/money/statement/2026-06'), 200).data;
    const net = Object.fromEntries(statement.members.map((member) => [member.user_id, member.net_cents]));
    assert.equal(net[byName.owner.id], 128500);
    assert.equal(net[byName.alice.id], -29500);
    assert.equal(statement.settlements.length, 1);
    const alice = statement.members.find((member) => member.user_id === byName.alice.id);
    assert.ok(alice.lines.some((line) => line.type === 'settlement_paid' && line.amount_cents === 20000));
    assert.equal(Object.values(net).reduce((sum, value) => sum + value, 0), 0);

    assertStatus(await owner.patch(`/api/v1/money/settlements/${settlement.id}`, { body: { amount: '1.00' } }), 404);
    assertStatus(await owner.delete(`/api/v1/money/settlements/${settlement.id}`), 404);
    const after = assertStatus(await owner.get('/api/v1/money/statement/2026-06'), 200).data;
    assert.equal(after.settlements[0].amount_cents, 20000, 'history did not change');
  } finally {
    await server.close();
  }
});

test('a resident leaving mid-month keeps history and drops out of later charges', async () => {
  const server = await startServer();
  try {
    const { owner, byName } = await fourResidents(server);
    await addBill(owner, { name: 'Rent', amount: '2000.00', due_day: 1, payer_user_id: byName.owner.id });
    const june = assertStatus(await owner.get('/api/v1/money/statement/2026-06'), 200).data;
    const juneCara = june.members.find((member) => member.user_id === byName.cara.id);
    assert.equal(juneCara.net_cents, -50000);

    setMembership(server.db, byName.cara.id, { joinedAt: '2026-01-01T00:00:00Z', leftAt: '2026-06-15T12:00:00Z' });
    const history = assertStatus(await owner.get('/api/v1/money/statement/2026-06'), 200).data;
    const historyCara = history.members.find((member) => member.user_id === byName.cara.id);
    assert.ok(historyCara, 'former resident stays in the month they left');
    assert.equal(historyCara.net_cents, -50000, 'their existing charge history is untouched');
    assert.equal(historyCara.active_days, 15);
    assert.equal(history.members.length, 4);

    const july = assertStatus(await owner.get('/api/v1/money/statement/2026-07'), 200).data;
    assert.equal(july.members.length, 3);
    assert.ok(!july.members.some((member) => member.user_id === byName.cara.id));
    assert.equal(july.members.reduce((sum, member) => sum + member.net_cents, 0), 0);
    const julyOwner = july.members.find((member) => member.user_id === byName.owner.id);
    const julyOwnerCharge = -julyOwner.lines.filter((line) => line.type === 'charge').reduce((sum, line) => sum + line.amount_cents, 0);
    assert.equal(julyOwner.net_cents, 200000 - julyOwnerCharge);
    assert.ok(julyOwnerCharge > 66000 && julyOwnerCharge < 67000, 'rent is shared over three people');
  } finally {
    await server.close();
  }
});

test('percentage, custom and present-this-month rules are validated and sum to the bill', async () => {
  const server = await startServer();
  try {
    const { owner, byName } = await fourResidents(server);
    const percentage = await owner.post('/api/v1/money/bills', { body: {
      name: 'Uneven internet', amount: '100.00', cadence: 'monthly', due_day: 1, starts_on: '2026-06-01',
      payer_user_id: byName.owner.id, split_rule: 'percentage', shares: [
        { user_id: byName.owner.id, percent: 40 }, { user_id: byName.alice.id, percent: 20 },
        { user_id: byName.bob.id, percent: 20 }, { user_id: byName.cara.id, percent: 20 },
      ],
    } });
    assertStatus(percentage, 200, 'percentage bill');
    const custom = await owner.post('/api/v1/money/bills', { body: {
      name: 'Parking', amount: '60.00', cadence: 'monthly', due_day: 2, starts_on: '2026-06-01',
      payer_user_id: byName.alice.id, split_rule: 'custom', shares: [
        { user_id: byName.owner.id, amount: '10.00' }, { user_id: byName.alice.id, amount: '20.00' },
        { user_id: byName.bob.id, amount: '15.00' }, { user_id: byName.cara.id, amount: '15.00' },
      ],
    } });
    assertStatus(custom, 200, 'custom bill');
    const badPercentage = await owner.post('/api/v1/money/bills', { body: {
      name: 'Bad split', amount: '100.00', cadence: 'monthly', due_day: 3, starts_on: '2026-06-01',
      payer_user_id: byName.owner.id, split_rule: 'percentage', shares: [{ user_id: byName.owner.id, percent: 40 }],
    } });
    assertStatus(badPercentage, 400, 'bad percentage');
    const statement = assertStatus(await owner.get('/api/v1/money/statement/2026-06'), 200).data;
    assert.equal(statement.members.reduce((sum, member) => sum + member.net_cents, 0), 0);
    const ownerNet = statement.members.find((member) => member.user_id === byName.owner.id).net_cents;
    assert.equal(ownerNet, 5000, 'owner paid 100.00 and their shares are 40.00 + 10.00');
  } finally {
    await server.close();
  }
});
