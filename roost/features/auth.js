/** Authentication and first-run setup. */
import { HttpError, requireString } from '../lib/http.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { canUseAdminSurfaces, modeRules, defaultsForMode, isHouseholdMode, publicMode } from '../mode.js';
import {
  CSRF_COOKIE, SESSION_COOKIE, capsuleUser, clearSessionCookie, createSession, destroyCurrentSession,
  ensureCsrf, hashToken, setSessionCookie, verifyBootstrapToken,
} from '../auth.js';
import { householdModules, householdPayload } from './helpers.js';

const AVATAR_COLORS = ['#8B7355', '#A65D57', '#5D7A8A', '#6B7A5D', '#7D6A8B', '#A3844E'];

function sessionPayload(ctx, user) {
  const csrf = ensureCsrf(ctx.req, ctx.res);
  const rules = modeRules(ctx.db.prepare('SELECT mode FROM households WHERE id = 1').get().mode);
  const setupRequired = Number(ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get().n) === 0;
  return {
    data: {
      setupRequired,
      user: user ? capsuleUser(user) : null,
      household: user ? householdPayload(ctx.db, user, rules) : null,
      csrfToken: csrf,
      bootstrapEnabled: ctx.bootstrap.enabled,
      suspended: ctx.suspended,
    },
  };
}

export function registerAuthRoutes(router, { bootstrap = undefined, setupAllowed = true } = {}) {
  router.get('/api/v1/auth/session', (ctx) => {
    return sessionPayload(ctx, ctx.user);
  });

  router.post('/api/v1/auth/setup', async (ctx) => {
    if (!ctx.setupAllowed) {
      throw new HttpError(403, 'This household uses a private setup link from Roost Cloud.', 'setup_disabled');
    }
    const limit = ctx.rateLimit(`setup:${ctx.ip}`, 20, 15 * 60 * 1000);
    if (!limit.ok) throw new HttpError(429, 'Too many attempts. Please wait a few minutes.', 'rate_limited');
    const username = requireString(ctx.body.username, 'username', { min: 3, max: 64 });
    if (!/^[a-zA-Z0-9._-]{3,64}$/.test(username)) {
      throw new HttpError(400, 'Username may contain letters, numbers, dots, hyphens and underscores.', 'invalid_input', { field: 'username' });
    }
    const displayName = requireString(ctx.body.display_name, 'display_name', { min: 1, max: 80 });
    const password = requireString(ctx.body.password, 'password', { min: 8, max: 200, trim: false });
    const householdName = requireString(ctx.body.household_name, 'household_name', { min: 1, max: 80 });
    if (!isHouseholdMode(ctx.body.mode)) throw new HttpError(400, 'mode must be roommates or couple.', 'invalid_mode');
    const hostRules = modeRules(ctx.body.mode);
    const hash = await hashPassword(password);

    const created = ctx.withTx(() => {
      const count = Number(ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get().n);
      if (count > 0) throw new HttpError(409, 'This household is already set up.', 'already_setup');
      ctx.db.prepare(`
        UPDATE households SET name = ?, mode = ?, weekly_checkin_enabled = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = 1
      `).run(householdName, ctx.body.mode, hostRules.checkinsDefault ? 1 : 0);
      ctx.db.prepare('DELETE FROM household_modules').run();
      const insertModule = ctx.db.prepare('INSERT INTO household_modules (module_key, enabled) VALUES (?, ?)');
      for (const item of defaultsForMode(ctx.body.mode)) insertModule.run(item.key, item.enabled ? 1 : 0);
      const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
      const info = ctx.db.prepare(`
        INSERT INTO users (username, display_name, password_hash, role, avatar_color)
        VALUES (?, ?, ?, 'admin', ?)
      `).run(username, displayName, hash, color);
      return ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(Number(info.lastInsertRowid));
    });

    const token = createSession(ctx.db, created.id);
    setSessionCookie(ctx.req, ctx.res, token);
    return sessionPayload(ctx, created);
  });

  router.post('/api/v1/auth/login', async (ctx) => {
    const username = requireString(ctx.body.username, 'username', { min: 1, max: 64 });
    const password = requireString(ctx.body.password, 'password', { min: 1, max: 200, trim: false });
    const limit = ctx.rateLimit(`login:${ctx.ip}:${username.toLowerCase()}`, 25, 15 * 60 * 1000);
    if (!limit.ok) throw new HttpError(429, 'Too many sign-in attempts. Please wait a few minutes.', 'rate_limited');

    const found = ctx.db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    // Verify against a dummy hash to keep timing similar for unknown usernames.
    const stored = found?.password_hash || 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    const ok = await verifyPassword(password, stored);
    if (!found || !ok) throw new HttpError(401, 'That username and password do not match.', 'invalid_credentials');
    if (found.left_at) throw new HttpError(403, 'This account has left the household. Ask for an invite to rejoin.', 'left_household');

    const token = createSession(ctx.db, found.id);
    setSessionCookie(ctx.req, ctx.res, token);
    return sessionPayload(ctx, found);
  });

  router.post('/api/v1/auth/logout', (ctx) => {
    destroyCurrentSession(ctx.db, ctx.user);
    clearSessionCookie(ctx.req, ctx.res);
    return { data: { ok: true } };
  });

  router.post('/api/v1/auth/bootstrap', async (ctx) => {
    if (ctx.body?.token && typeof ctx.body.token !== 'string') throw new HttpError(400, 'A bootstrap token is required.', 'bootstrap_invalid');
    const token = String(ctx.body?.token || '');
    const payload = verifyBootstrapToken(token, ctx.bootstrap);
    const rules = modeRules(payload.household.mode);
    if (!isHouseholdMode(payload.household.mode)) throw new HttpError(400, 'The bootstrap token has an unknown mode.', 'bootstrap_invalid');
    const name = requireString(payload.household.name, 'household.name', { min: 1, max: 80 });
    const username = requireString(payload.user.username, 'user.username', { min: 3, max: 64 });
    const displayName = requireString(payload.user.display_name, 'user.display_name', { min: 1, max: 80 });
    if (!/^[a-zA-Z0-9._-]{3,64}$/.test(username)) throw new HttpError(400, 'The bootstrap username is invalid.', 'bootstrap_invalid');

    const created = ctx.withTx(() => {
      if (Number(ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get().n) > 0) {
        throw new HttpError(409, 'This household has already been bootstrapped.', 'already_setup');
      }
      const used = ctx.db.prepare('SELECT jti FROM bootstrap_tokens WHERE jti = ?').get(payload.jti);
      if (used) throw new HttpError(409, 'This bootstrap token was already used.', 'bootstrap_used');
      ctx.db.prepare(`
        UPDATE households SET name = ?, mode = ?, weekly_checkin_enabled = ?,
          updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = 1
      `).run(name, payload.household.mode, rules.checkinsDefault ? 1 : 0);
      ctx.db.prepare('DELETE FROM household_modules').run();
      const insertModule = ctx.db.prepare('INSERT INTO household_modules (module_key, enabled) VALUES (?, ?)');
      for (const item of defaultsForMode(payload.household.mode)) insertModule.run(item.key, item.enabled ? 1 : 0);
      const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
      const info = ctx.db.prepare(`
        INSERT INTO users (username, display_name, password_hash, role, avatar_color)
        VALUES (?, ?, ?, 'admin', ?)
      `).run(username, displayName, payload.user.password_hash, color);
      ctx.db.prepare('INSERT INTO bootstrap_tokens (jti) VALUES (?)').run(payload.jti);
      return ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(Number(info.lastInsertRowid));
    });

    const session = createSession(ctx.db, created.id);
    setSessionCookie(ctx.req, ctx.res, session);
    return sessionPayload(ctx, created);
  });

  router.get('/api/v1/cloud/billing', (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Please sign in to continue.', 'auth_required');
    if (!ctx.billing) return { data: { enabled: false } };
    return { data: { ...ctx.billing.status(), can_manage: canUseAdminSurfaces(ctx.rules, ctx.user) } };
  });

  router.post('/api/v1/cloud/billing/checkout', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Please sign in to continue.', 'auth_required');
    if (!ctx.billing) throw new HttpError(503, 'Billing is not configured on this server.', 'billing_disabled');
    if (!canUseAdminSurfaces(ctx.rules, ctx.user)) throw new HttpError(403, 'Only an administrator can manage billing.', 'admin_required');
    const plan = requireString(ctx.body.plan, 'plan', { min: 1, max: 20 });
    const result = await ctx.billing.checkout(plan);
    return { data: result };
  });

  router.post('/api/v1/cloud/billing/portal', async (ctx) => {
    if (!ctx.user) throw new HttpError(401, 'Please sign in to continue.', 'auth_required');
    if (!ctx.billing) throw new HttpError(503, 'Billing is not configured on this server.', 'billing_disabled');
    if (!canUseAdminSurfaces(ctx.rules, ctx.user)) throw new HttpError(403, 'Only an administrator can manage billing.', 'admin_required');
    const result = await ctx.billing.portal();
    return { data: result };
  });
}

export function publicSetupModes() {
  return ['roommates', 'couple'].map((mode) => publicMode(modeRules(mode)));
}
