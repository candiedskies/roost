import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, setupHouse, assertStatus } from './helpers.js';
import { hashPassword } from '../roost/lib/password.js';
import { signBootstrapPayload } from '../roost/auth.js';

function bootstrapToken(payload, secret) {
  return signBootstrapPayload(payload, secret);
}

test('bootstrap token creates owner + household + mode once, then login works', async () => {
  const secret = 's'.repeat(64);
  const server = await startServer({ ROOST_BOOTSTRAP_ENABLED: 'true', ROOST_BOOTSTRAP_SECRET: secret });
  try {
    const passwordHash = await hashPassword('cloud password 123');
    const payload = {
      jti: 'boot-1',
      exp: Math.floor(Date.now() / 1000) + 600,
      household: { name: 'Cloud Flat', mode: 'couple' },
      user: { username: 'cloudowner', display_name: 'Cloud Owner', password_hash: passwordHash },
    };
    const token = bootstrapToken(payload, secret);
    const client = new Client(server.baseUrl);
    assertStatus(await client.get('/api/v1/auth/session'), 200, 'session');
    const booted = await client.post('/api/v1/auth/bootstrap', { body: { token }, csrf: false });
    const data = assertStatus(booted, 200, 'bootstrap').data;
    assert.equal(data.user.username, 'cloudowner');
    assert.equal(data.household.name, 'Cloud Flat');
    assert.equal(data.household.mode_id, 'couple');
    assert.equal(data.setupRequired, false);
    const session = assertStatus(await client.get('/api/v1/auth/session'), 200).data;
    assert.equal(session.setupRequired, false);
    assert.equal(session.user.username, 'cloudowner');

    assertStatus(await client.post('/api/v1/auth/bootstrap', { body: { token }, csrf: false }), 409, 'token cannot be reused');

    const loginClient = new Client(server.baseUrl);
    await loginClient.get('/api/v1/auth/session');
    const login = await loginClient.post('/api/v1/auth/login', { body: { username: 'cloudowner', password: 'cloud password 123' } });
    assertStatus(login, 200, 'login after bootstrap');
    assert.equal(login.data.data.household.mode_id, 'couple');
  } finally {
    await server.close();
  }
});

test('bootstrap endpoint is disabled unless explicitly enabled and refuses bad signatures', async () => {
  const server = await startServer({ ROOST_BOOTSTRAP_ENABLED: undefined, ROOST_BOOTSTRAP_SECRET: undefined });
  try {
    const client = new Client(server.baseUrl);
    await client.get('/api/v1/auth/session');
    const disabled = await client.post('/api/v1/auth/bootstrap', { body: { token: 'x.y' }, csrf: false });
    assertStatus(disabled, 404, 'bootstrap disabled');
    assert.equal(disabled.data.code, 'bootstrap_disabled');
  } finally {
    await server.close();
  }

  const secret = 'k'.repeat(64);
  const enabled = await startServer({ ROOST_BOOTSTRAP_ENABLED: 'true', ROOST_BOOTSTRAP_SECRET: secret });
  try {
    const client = new Client(enabled.baseUrl);
    await client.get('/api/v1/auth/session');
    const bad = await client.post('/api/v1/auth/bootstrap', { body: { token: `${Buffer.from('{}').toString('base64url')}.bad` }, csrf: false });
    assertStatus(bad, 401, 'bad signature');
  } finally {
    await enabled.close();
  }
});
