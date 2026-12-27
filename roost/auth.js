/** Sessions, cookies, CSRF and member lookup for Roost. */
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { appendCookie, isSecure, parseCookies, safeEqualText, serializeCookie, HttpError } from './lib/http.js';
import { modeRules } from './mode.js';

export const SESSION_COOKIE = 'roost_session';
export const CSRF_COOKIE = 'roost_csrf';
const SESSION_DAYS = 30;
const INVITE_DAYS = 7;

export function hashToken(token) {
  return createHash('sha256').update(String(token || '')).digest('hex');
}

export function capsuleUser(user) {
  if (!user) return null;
  return {
    id: Number(user.id),
    username: user.username,
    display_name: user.display_name,
    role: user.role,
    avatar_color: user.avatar_color,
    joined_at: user.joined_at,
    left_at: user.left_at ?? null,
  };
}

export function publicUser(user) {
  const out = capsuleUser(user);
  if (!out) return null;
  const rules = modeRules('roommates');
  // Role is still returned, but callers decide admin surfaces from household mode.
  // Keep this function free of mode knowledge; the rules argument version below
  // is used by the household response.
  void rules;
  return out;
}

export function memberForRequest(db, req) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!token) return null;
  const session = db.prepare(`
    SELECT s.token_hash, s.expires_at, s.user_id,
           u.id, u.username, u.display_name, u.role, u.avatar_color,
           u.joined_at, u.left_at, u.created_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(hashToken(token));
  if (!session) return null;
  const now = new Date();
  if (new Date(session.expires_at).getTime() <= now.getTime()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(session.token_hash);
    return null;
  }
  if (session.left_at) return null;
  // Sliding expiry: one small write per request is cheap on a household server.
  const expires = new Date(now.getTime() + SESSION_DAYS * 86400000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  db.prepare(`
    UPDATE sessions
    SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), expires_at = ?
    WHERE token_hash = ?
  `).run(expires, session.token_hash);
  return {
    id: Number(session.id),
    username: session.username,
    display_name: session.display_name,
    role: session.role,
    avatar_color: session.avatar_color,
    joined_at: session.joined_at,
    left_at: session.left_at ?? null,
    token_hash: session.token_hash,
  };
}

export function ensureCsrf(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[CSRF_COOKIE] && /^[A-Za-z0-9_-]{20,200}$/.test(cookies[CSRF_COOKIE])) {
    return cookies[CSRF_COOKIE];
  }
  const token = randomBytes(32).toString('base64url');
  appendCookie(res, serializeCookie(CSRF_COOKIE, token, {
    httpOnly: false,
    secure: isSecure(req),
    sameSite: 'Lax',
    maxAge: SESSION_DAYS * 86400,
  }));
  return token;
}

export function requireCsrf(req) {
  const cookies = parseCookies(req.headers.cookie);
  const fromCookie = cookies[CSRF_COOKIE] || '';
  const fromHeader = String(req.headers['x-csrf-token'] || '');
  if (!fromCookie || !fromHeader || !safeEqualText(fromCookie, fromHeader)) {
    throw new HttpError(403, 'Your session could not be verified. Refresh and try again.', 'csrf');
  }
  return fromCookie;
}

export function createSession(db, userId) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(hashToken(token), Number(userId), expires);
  return token;
}

export function setSessionCookie(req, res, token) {
  appendCookie(res, serializeCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isSecure(req),
    sameSite: 'Lax',
    maxAge: SESSION_DAYS * 86400,
  }));
}

export function clearSessionCookie(req, res) {
  const base = {
    httpOnly: true,
    secure: isSecure(req),
    sameSite: 'Lax',
    maxAge: 0,
  };
  appendCookie(res, serializeCookie(SESSION_COOKIE, '', base));
}

export function destroyCurrentSession(db, user) {
  if (user?.token_hash) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(user.token_hash);
}

export function createInvite(db, userId) {
  const token = randomBytes(24).toString('base64url');
  const expires = new Date(Date.now() + INVITE_DAYS * 86400000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  db.prepare('INSERT INTO invites (token_hash, created_by, expires_at) VALUES (?, ?, ?)').run(hashToken(token), Number(userId), expires);
  return { token, expires_at: expires };
}

export function verifyInvite(db, token) {
  const row = db.prepare(`
    SELECT i.token_hash, i.created_by, i.expires_at, i.used_by, i.used_at, u.display_name AS inviter_name, u.left_at AS inviter_left_at
    FROM invites i JOIN users u ON u.id = i.created_by
    WHERE i.token_hash = ?
  `).get(hashToken(token));
  if (!row) throw new HttpError(404, 'This invite link is not valid.', 'invite_not_found');
  if (row.used_at) throw new HttpError(409, 'This invite has already been used.', 'invite_used');
  if (row.inviter_left_at) throw new HttpError(410, 'The person who sent this invite has left the household.', 'invite_expired');
  if (new Date(row.expires_at).getTime() <= Date.now()) throw new HttpError(410, 'This invite has expired. Ask for a new one.', 'invite_expired');
  return row;
}

export function isSuspended() {
  if (process.env.ROOST_SUSPENDED === '1') return true;
  const file = process.env.ROOST_SUSPENDED_FILE;
  return Boolean(file && existsSync(file));
}

/**
 * Verify a signed bootstrap token from the control plane.
 * Token shape: base64url(JSON payload).base64url(HMAC-SHA256).
 */
export function verifyBootstrapToken(token, config = {}) {
  const enabled = config.enabled ?? process.env.ROOST_BOOTSTRAP_ENABLED === 'true';
  const secret = config.secret ?? process.env.ROOST_BOOTSTRAP_SECRET ?? '';
  if (!enabled) {
    throw new HttpError(404, 'Bootstrap is not enabled on this server.', 'bootstrap_disabled');
  }
  if (secret.length < 32) throw new HttpError(503, 'Bootstrap is not configured.', 'bootstrap_unconfigured');
  if (typeof token !== 'string' || token.length > 8192) throw new HttpError(400, 'A bootstrap token is required.', 'bootstrap_invalid');
  const [payloadPart, sigPart] = token.split('.');
  if (!payloadPart || !sigPart) throw new HttpError(400, 'The bootstrap token is malformed.', 'bootstrap_invalid');
  const expected = createHmac('sha256', secret).update(payloadPart).digest();
  let supplied;
  try { supplied = Buffer.from(sigPart, 'base64url'); } catch { throw new HttpError(400, 'The bootstrap token is malformed.', 'bootstrap_invalid'); }
  if (expected.length !== supplied.length || !timingSafeEqualSafe(expected, supplied)) {
    throw new HttpError(401, 'The bootstrap token is not valid.', 'bootstrap_invalid');
  }
  let payload;
  try { payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')); } catch {
    throw new HttpError(400, 'The bootstrap token is malformed.', 'bootstrap_invalid');
  }
  if (!payload || typeof payload !== 'object') throw new HttpError(400, 'The bootstrap token is malformed.', 'bootstrap_invalid');
  if (!payload.jti || typeof payload.jti !== 'string') throw new HttpError(400, 'The bootstrap token has no id.', 'bootstrap_invalid');
  if (!Number.isFinite(payload.exp) || payload.exp * 1000 <= Date.now()) {
    throw new HttpError(410, 'This bootstrap link has expired.', 'bootstrap_expired');
  }
  if (!payload.household?.name || !payload.household?.mode || !payload.user?.username || !payload.user?.password_hash) {
    throw new HttpError(400, 'The bootstrap token is incomplete.', 'bootstrap_invalid');
  }
  return payload;
}

function timingSafeEqualSafe(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/** Sign a token in tests and in the control plane. Exported for shared use. */
export function signBootstrapPayload(payload, secret) {
  const payloadPart = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret).update(payloadPart).digest('base64url');
  return `${payloadPart}.${sig}`;
}

export function newBootstrapId() {
  return randomUUID();
}

export function readBootstrapPayloadFromFile(token) {
  // Kept small for provisioning scripts that receive the token as a file.
  return readFileSync(token, 'utf8').trim();
}
