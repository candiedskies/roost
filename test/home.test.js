import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, setupHouse, joinMember, assertStatus } from './helpers.js';

test('supplies stay separate from groceries and jump onto the shopping list once', async () => {
  const server = await startServer();
  try {
    const owner = new Client(server.baseUrl);
    await setupHouse(owner);
    const { client: resident } = await joinMember(owner, server.baseUrl, { username: 'sam', displayName: 'Sam' });
    const supply = assertStatus(await owner.post('/api/v1/supplies', { body: {
      name: 'Toilet paper', quantity: '4 rolls', par_level: '6 rolls', notes: 'Recycled',
    } }), 200, 'add supply').data;
    assert.equal(supply.on_shopping_list, false);

    assertStatus(await owner.post('/api/v1/shopping', { body: { name: 'Milk', quantity: '2', category: 'groceries' } }), 200, 'add groceries');
    const tapped = await resident.post(`/api/v1/supplies/${supply.id}/to-shopping`, { body: {} });
    const result = assertStatus(tapped, 200, 'one tap').data;
    assert.equal(result.already_on_list, false);
    assert.equal(result.item.category, 'supplies');

    const tappedAgain = assertStatus(await resident.post(`/api/v1/supplies/${supply.id}/to-shopping`, { body: {} }), 200, 'second tap').data;
    assert.equal(tappedAgain.already_on_list, true);
    const shopping = assertStatus(await owner.get('/api/v1/shopping?include_checked=1'), 200).data;
    assert.equal(shopping.filter((item) => item.name === 'Toilet paper').length, 1);
    assert.equal(shopping.find((item) => item.name === 'Toilet paper').category, 'supplies');
    assert.equal(shopping.find((item) => item.name === 'Milk').category, 'groceries');
    const supplies = assertStatus(await owner.get('/api/v1/supplies'), 200).data;
    assert.equal(supplies[0].on_shopping_list, true);
    assert.ok(supplies[0].last_ordered_at);
  } finally {
    await server.close();
  }
});

test('house info is readable by everyone and editable only by an admin surface', async () => {
  const server = await startServer();
  try {
    const owner = new Client(server.baseUrl);
    await setupHouse(owner);
    const { client: resident } = await joinMember(owner, server.baseUrl, { username: 'sam', displayName: 'Sam' });
    const saved = await owner.put('/api/v1/house-info', { body: {
      wifi_name: 'OakNet', wifi_password: 'not-a-real-password', landlord_name: 'Mira',
      landlord_contact: 'mira@example.test', lease_end: '2027-03-31', bin_day: 'Tuesday',
      rules: 'Quiet after 22:00. Bins go out Monday night.',
    } });
    assertStatus(saved, 200, 'save house info');
    const read = assertStatus(await resident.get('/api/v1/house-info'), 200).data;
    assert.equal(read.wifi_name, 'OakNet');
    assert.equal(read.lease_end, '2027-03-31');
    assert.equal(read.rules, 'Quiet after 22:00. Bins go out Monday night.');
    const forbidden = await resident.put('/api/v1/house-info', { body: { wifi_name: 'Nope' } });
    assertStatus(forbidden, 403, 'resident cannot edit');
    assert.equal(forbidden.data.code, 'admin_required');
  } finally {
    await server.close();
  }
});
