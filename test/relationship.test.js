import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, setupHouse, joinMember, assertStatus } from './helpers.js';

test('couple relationship features: dates, private journal, on-this-day, votes, goals and check-in', async () => {
  const server = await startServer();
  try {
    const owner = new Client(server.baseUrl);
    await setupHouse(owner, { mode: 'couple', householdName: 'Our Place' });
    const { client: partner } = await joinMember(owner, server.baseUrl, { username: 'partner', displayName: 'Partner' });

    const date = assertStatus(await owner.post('/api/v1/relationship/dates', { body: {
      title: 'Anniversary', event_date: '2020-06-15', recurs_yearly: true, notes: 'The day we met',
    } }), 200, 'add date').data;
    assert.match(date.next_occurrence, /-06-15$/);
    assert.ok(date.days_until >= 0);
    const dates = assertStatus(await partner.get('/api/v1/relationship/dates'), 200).data;
    assert.equal(dates[0].title, 'Anniversary');

    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const entry = assertStatus(await owner.post('/api/v1/relationship/journal', { body: {
      entry_date: '2026-06-15', title: 'Slow Sunday', body: 'Long breakfast and a walk.', mood: 'good', photo: png,
    } }), 200, 'journal entry').data;
    assert.equal(entry.mood, 'good');
    assert.ok(entry.photo.startsWith('data:image/png;base64,'));
    const journal = assertStatus(await partner.get('/api/v1/relationship/journal'), 200).data;
    assert.equal(journal.length, 1);
    assert.equal(journal[0].created_by_name, 'Owner');
    const outsider = new Client(server.baseUrl);
    assertStatus(await outsider.get('/api/v1/relationship/journal'), 401, 'journal is private to the household');

    const memory = assertStatus(await owner.post('/api/v1/relationship/memories', { body: {
      title: 'Lake weekend', body: 'Rented a tiny boat.', occurred_on: '2020-06-15',
    } }), 200, 'memory').data;
    const onThisDay = assertStatus(await partner.get('/api/v1/relationship/on-this-day?date=2026-06-15'), 200).data;
    assert.equal(onThisDay.memories.length, 1);
    assert.equal(onThisDay.memories[0].years_ago, 6);
    assert.equal(onThisDay.memories[0].title, 'Lake weekend');

    const idea = assertStatus(await owner.post('/api/v1/relationship/ideas', { body: {
      title: 'Coast day trip', notes: 'Take the train',
    } }), 200, 'idea').data;
    assertStatus(await partner.post(`/api/v1/relationship/ideas/${idea.id}/vote`, { body: { vote: 1 } }), 200, 'partner vote');
    const ownVote = assertStatus(await owner.post(`/api/v1/relationship/ideas/${idea.id}/vote`, { body: { vote: -1 } }), 200, 'owner vote').data;
    assert.equal(ownVote.score, 0);
    assert.equal(ownVote.my_vote, -1);
    assertStatus(await owner.patch(`/api/v1/relationship/ideas/${idea.id}`, { body: { status: 'done' } }), 200, 'close idea');
    assertStatus(await partner.post(`/api/v1/relationship/ideas/${idea.id}/vote`, { body: { vote: 1 } }), 409, 'voting is closed');

    const goal = assertStatus(await owner.post('/api/v1/relationship/goals', { body: {
      title: 'Cook together', target_count: 5, unit: 'dinners',
    } }), 200, 'goal').data;
    const progress = assertStatus(await partner.post(`/api/v1/relationship/goals/${goal.id}/progress`, { body: { delta: 2 } }), 200, 'progress').data;
    assert.equal(progress.current_count, 2);
    assert.equal(progress.progress_percent, 40);
    const completed = assertStatus(await owner.post(`/api/v1/relationship/goals/${goal.id}/progress`, { body: { delta: 3 } }), 200, 'complete goal').data;
    assert.equal(completed.status, 'done');
    assert.equal(completed.progress_percent, 100);

    assertStatus(await owner.get('/api/v1/relationship/checkins'), 403, 'check-in off by default');
    assertStatus(await owner.patch('/api/v1/household/checkins', { body: { enabled: true } }), 200, 'turn on check-in');
    const checkin = assertStatus(await partner.post('/api/v1/relationship/checkins', { body: { note: 'We had a good week.' } }), 200, 'save check-in').data;
    assert.equal(checkin.note, 'We had a good week.');
    const checkins = assertStatus(await owner.get('/api/v1/relationship/checkins'), 200).data;
    assert.equal(checkins.length, 1);
    assertStatus(await owner.patch('/api/v1/household/checkins', { body: { enabled: false } }), 200, 'turn off check-in');
    assertStatus(await partner.get('/api/v1/relationship/checkins'), 403, 'check-in off again');
  } finally {
    await server.close();
  }
});

test('roommates do not get relationship modules unless enabled', async () => {
  const server = await startServer();
  try {
    const owner = new Client(server.baseUrl);
    await setupHouse(owner, { mode: 'roommates' });
    assertStatus(await owner.get('/api/v1/relationship/dates'), 403, 'dates off');
    assertStatus(await owner.get('/api/v1/relationship/journal'), 403, 'journal off');
    assertStatus(await owner.get('/api/v1/relationship/memories'), 403, 'memories off');
  } finally {
    await server.close();
  }
});
