/** Small HTTP helpers shared by Roost routes. */
import { randomBytes, timingSafeEqual } from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message, code = undefined, extra = undefined) {
    super(message);
    this.status = status;
    this.code = code ?? status;
    this.extra = extra;
  }
}

export function sendJson(res, status, payload, headers = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

export function sendEmpty(res, status = 204, headers = {}) {
  res.writeHead(status, { 'Cache-Control': 'no-store', ...headers });
  res.end();
}

export function sendError(res, error) {
  if (error instanceof HttpError) {
    return sendJson(res, error.status, {
      error: error.message,
      code: error.code,
      ...(error.extra || {}),
    });
  }
  console.error('[Roost] request failed:', error);
  return sendJson(res, 500, { error: 'Something went wrong on the server.', code: 500 });
}

export function parseCookies(header) {
  const out = Object.create(null);
  for (const part of String(header || '').split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    const key = part.slice(0, at).trim();
    const raw = part.slice(at + 1).trim();
    if (!key) continue;
    try { out[key] = decodeURIComponent(raw); } catch { out[key] = raw; }
  }
  return out;
}

export function serializeCookie(name, value, options = {}) {
  const pieces = [`${name}=${encodeURIComponent(value)}`];
  pieces.push(`Path=${options.path || '/'}`);
  if (options.maxAge !== undefined) pieces.push(`Max-Age=${Math.floor(options.maxAge)}`);
  if (options.httpOnly !== false) pieces.push('HttpOnly');
  if (options.secure) pieces.push('Secure');
  pieces.push(`SameSite=${options.sameSite || 'Lax'}`);
  return pieces.join('; ');
}

export function appendCookie(res, cookie) {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) res.setHeader('Set-Cookie', [cookie]);
  else if (Array.isArray(existing)) res.setHeader('Set-Cookie', [...existing, cookie]);
  else res.setHeader('Set-Cookie', [String(existing), cookie]);
}

export function clientIp(req) {
  if (process.env.ROOST_TRUST_PROXY === '1') {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket?.remoteAddress || 'local';
}

export function isSecure(req) {
  if (process.env.ROOST_SECURE_COOKIES === 'true') return true;
  if (process.env.ROOST_SECURE_COOKIES === 'false') return false;
  if (process.env.ROOST_TRUST_PROXY === '1') {
    return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  }
  return Boolean(req.socket?.encrypted);
}

export function readBody(req, maxBytes = 3 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new HttpError(413, `Request body is too large (limit ${Math.round(maxBytes / 1024 / 1024)} MB).`, 'too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new HttpError(400, 'The request body must be a JSON object.', 'bad_json'));
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'Invalid JSON in request body.', 'bad_json'));
      }
    });
    req.on('error', reject);
  });
}

export function csrfToken() {
  return randomBytes(32).toString('base64url');
}

export function safeEqualText(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function requireString(value, field, { min = 1, max = 200, trim = true } = {}) {
  if (typeof value !== 'string') throw new HttpError(400, `${field} is required.`, 'invalid_input', { field });
  const out = trim ? value.trim() : value;
  if (out.length < min || out.length > max) {
    throw new HttpError(400, `${field} must be between ${min} and ${max} characters.`, 'invalid_input', { field });
  }
  return out;
}

export function optionalString(value, field, { max = 200, trim = true } = {}) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new HttpError(400, `${field} must be text.`, 'invalid_input', { field });
  const out = trim ? value.trim() : value;
  if (out.length > max) throw new HttpError(400, `${field} is too long.`, 'invalid_input', { field });
  return out || null;
}

export function requireInt(value, field, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, `${field} must be a whole number between ${min} and ${max}.`, 'invalid_input', { field });
  }
  return n;
}

export function parseDateOnly(value, field = 'date') {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, `${field} must use YYYY-MM-DD.`, 'invalid_input', { field });
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, `${field} is not a real date.`, 'invalid_input', { field });
  }
  return value;
}

export function parsePeriod(value) {
  const text = String(value || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(text)) {
    throw new HttpError(400, 'period must use YYYY-MM.', 'invalid_input', { field: 'period' });
  }
  return text;
}
