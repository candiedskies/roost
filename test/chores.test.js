import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, setupHouse, joinMember, assertStatus } from './helpers.js';

test('chore weights, completion history and fairness shares reconcile without ranking', async () => {
  const server = await startServer();
  try {
    const owner = new Client(server.baseUrl);
    await setupHouse(owner);
    const { client: member } = await joinMember(owner, server.baseUrl, { username: 'sam', displayName: 'Sam' });
    const users = server.db.prepare('SELECT id, username FROM users ORDER BY id').all();
    const byName = Object.fromEntries(users.map((u) => [u.username, u]));

    const dishes = assertStatus(await owner.post('/api/v1/chores', { body: {
      title: 'Dishes', points: 5, cadence: 'weekly', assigned_user_id: byName.sam.id,
    } }), 200, 'create chore').data;
    const bins = assertStatus(await member.post('/api/v1/chores', { body: {
      title: 'Bins', points: 1, cadence: 'weekly', assigned_user_id: byName.owner.id,
    } }), 200, 'create second chore').data;

    const done = await member.post(`/api/v1/chores/${dishes.id}/complete`, { body: {} });
    assert.equal(assertStatus(done, 200, 'complete dishes').data.points, 5);
    assertStatus(await owner.post(`/api/v1/chores/${bins.id}/complete`, { body: {} }), 200, 'complete bins');

    const history = assertStatus(await owner.get('/api/v1/chores/completions'), 200).data;
    assert.equal(history.length, 2);
    assert.equal(history[0].chore_title, 'Bins');
    assert.equal(history[1].points, 5);

    const fairness = assertStatus(await owner.get('/api/v1/fairness'), 200).data;
    assert.equal(fairness.month.total_points, 6);
    const people = fairness.month.people;
    assert.equal(people.length, 2);
    assert.equal(people.reduce((sum, person) => sum + person.points, 0), 6);
    const sam = people.find((person) => person.user_id === byName.sam.id);
    const ownerPerson = people.find((person) => person.user_id === byName.owner.id);
    assert.equal(sam.points, 5);
    assert.equal(ownerPerson.points, 1);
    assert.equal(sam.share + ownerPerson.share, 1);
    assert.ok(Math.abs(sam.share_percent + ownerPerson.share_percent - 100) <= 0.2);
    for (const person of people) {
      assert.equal('rank' in person, false);
      assert.equal('leaderboard' in person, false);
    }
    assert.ok(fairness.quarter);
    assert.equal(fairness.quarter.total_points, 6);
  } finally {
    await server.close();
  }
});

test('chore swap requests wait for the other person and move the chore only when accepted', async () => {
  const server = await startServer();
  try {
    const owner = new Client(server.baseUrl);
    await setupHouse(owner);
    const { client: member } = await joinMember(owner, server.baseUrl, { username: 'sam', displayName: 'Sam' });
    const users = server.db.prepare('SELECT id, username FROM users ORDER BY id').all();
    const byName = Object.fromEntries(users.map((u) => [u.username, u]));

    const chore = assertStatus(await member.post('/api/v1/chores', { body: {
      title: 'Vacuum', points: 3, assigned_user_id: byName.sam.id,
    } }), 200).data;
    const proposed = await member.post(`/api/v1/chores/${chore.id}/swaps`, { body: { to_user_id: byName.owner.id } });
    const swap = assertStatus(proposed, 200, 'propose swap').data;
    assert.equal(swap.status, 'proposed');
    assertStatus(await owner.post(`/api/v1/chores/${chore.id}/swaps`, { body: { to_user_id: byName.sam.id } }), 403, 'only the assignee can propose');
    assertStatus(await member.post(`/api/v1/chores/${chore.id}/swaps`, { body: { to_user_id: byName.owner.id } }), 409, 'one pending swap');
    const accepted = await owner.post(`/api/v1/chores/swaps/${swap.id}/accept`, { body: {} });
    assertStatus(accepted, 200, 'accept swap');
    const chores = assertStatus(await owner.get('/api/v1/chores'), 200).data;
    assert.equal(chores.find((item) => item.id === chore.id).assigned_user_id, byName.owner.id);

    const second = assertStatus(await owner.post('/api/v1/chores', { body: {
      title: 'Bathroom', points: 2, assigned_user_id: byName.owner.id,
    } }), 200).data;
    const secondProposal = assertStatus(await owner.post(`/api/v1/chores/${second.id}/swaps`, { body: { to_user_id: byName.sam.id } }), 200).data;
    assertStatus(await member.post(`/api/v1/chores/swaps/${secondProposal.id}/decline`, { body: {} }), 200, 'decline swap');
    const after = assertStatus(await owner.get('/api/v1/chores'), 200).data;
    assert.equal(after.find((item) => item.id === second.id).assigned_user_id, byName.owner.id);
  } finally {
    await server.close();
  }
});
