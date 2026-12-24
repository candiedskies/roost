/** Test helpers: boot Roost in memory and talk to it with a cookie jar. */
import assert from 'node:assert/strict';
import { openDb, closeDb } from '../roost/db.js';
import { createHttpServer } from '../roost/app.js';

export async function startServer(env = {}) {
  const previous = {};
  for (const [key, value] of Object.entries(env)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  const db = openDb(':memory:');
  const server = createHttpServer({ db });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  let closed = false;
  return {
    db, server, baseUrl,
    async close() {
      if (closed) return;
      closed = true;
      await new Promise((resolve) => server.close(resolve));
      closeDb(db);
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    },
  };
}

export class Client {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }

  cookieHeader() {
    return [...this.cookies.entries()].map(([key, value]) => `${key}=${value}`).join('; ');
  }

  storeCookies(response) {
    const list = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie')].filter(Boolean);
    for (const line of list) {
      const first = String(line).split(';')[0];
      const at = first.indexOf('=');
      if (at < 0) continue;
      const name = first.slice(0, at).trim();
      const value = first.slice(at + 1).trim();
      if (/Max-Age=0/i.test(String(line)) || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  async request(method, path, { body = undefined, csrf = true, headers = {} } = {}) {
    const requestHeaders = { Accept: 'application/json', ...headers };
    const cookie = this.cookieHeader();
    if (cookie) requestHeaders.Cookie = cookie;
    if (method !== 'GET' && method !== 'HEAD' && csrf) {
      const token = this.cookies.get('roost_csrf');
      if (token) requestHeaders['X-CSRF-Token'] = token;
    }
    const options = { method, headers: requestHeaders };
    if (body !== undefined) {
      requestHeaders['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    const response = await fetch(`${this.baseUrl}${path}`, options);
    this.storeCookies(response);
    let data = null;
    const text = await response.text();
    if (text) { try { data = JSON.parse(text); } catch { data = text; } }
    return { status: response.status, data, headers: response.headers };
  }

  get(path, options) { return this.request('GET', path, options); }
  post(path, options) { return this.request('POST', path, options); }
  put(path, options) { return this.request('PUT', path, options); }
  patch(path, options) { return this.request('PATCH', path, options); }
  delete(path, options) { return this.request('DELETE', path, options); }
}

export function assertStatus(response, expected, label = '') {
  const wanted = Array.isArray(expected) ? expected : [expected];
  assert.ok(wanted.includes(response.status), `${label} expected ${wanted.join('/')} but got ${response.status}: ${JSON.stringify(response.data)}`);
  return response.data;
}

export async function bootstrapSession(client) {
  return client.get('/api/v1/auth/session');
}

export async function setupHouse(client, { mode = 'roommates', householdName = 'Test House', username = 'owner', displayName = 'Owner', password = 'correct horse battery staple' } = {}) {
  const session = await bootstrapSession(client);
  assertStatus(session, 200, 'session');
  const response = await client.post('/api/v1/auth/setup', { body: {
    mode, household_name: householdName, username, display_name: displayName, password,
  } });
  assertStatus(response, 200, 'setup');
  return response.data.data;
}

export async function joinMember(owner, baseUrl, { username, displayName, password = 'correct horse battery staple' } = {}) {
  const invite = await owner.post('/api/v1/household/invites', { body: {} });
  const inviteData = assertStatus(invite, 200, 'invite');
  const client = new Client(baseUrl);
  const session = await client.get('/api/v1/auth/session');
  assertStatus(session, 200, 'invitee session');
  const joined = await client.post('/api/v1/household/join', { body: {
    token: inviteData.data.token, username, display_name: displayName, password,
  } });
  assertStatus(joined, 200, 'join');
  return { client, joined: joined.data.data };
}

export async function login(client, username, password = 'correct horse battery staple') {
  await client.get('/api/v1/auth/session');
  const response = await client.post('/api/v1/auth/login', { body: { username, password } });
  return assertStatus(response, 200, 'login');
}

export function setMembership(db, userId, { joinedAt, leftAt }) {
  db.prepare('UPDATE users SET joined_at = ?, left_at = ? WHERE id = ?').run(joinedAt, leftAt, Number(userId));
}

export function addUserToHousehold(db, { username, displayName, role = 'member', joinedAt = '2026-01-01T00:00:00Z', leftAt = null, passwordHash = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' }) {
  const info = db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role, joined_at, left_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(username, displayName, passwordHash, role, joinedAt, leftAt);
  return Number(info.lastInsertRowid);
}
