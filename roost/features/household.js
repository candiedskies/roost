/** Household, membership, invites and account data. */
import { HttpError, optionalString, requireString } from '../lib/http.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { modeRules } from '../mode.js';
import {
  capsuleUser, clearSessionCookie, createInvite, createSession, destroyCurrentSession, setSessionCookie,
  verifyInvite,
} from '../auth.js';
import {
  activeMemberRows, activeMembers, householdPayload, memberById, publicMember,
  requireAdminSurfaces, requireUser,
} from './helpers.js';

const AVATAR_COLORS = ['#8B7355', '#A65D57', '#5D7A8A', '#6B7A5D', '#7D6A8B', '#A3844E'];
const EXPORT_TABLES = [
  'households', 'household_modules', 'users', 'calendar_events', 'notes', 'shopping_items', 'supplies',
  'chores', 'chore_completions', 'chore_swaps', 'house_info', 'bills', 'bill_shares', 'bill_charges',
  'settlements', 'important_dates', 'journal_entries', 'memories', 'together_ideas', 'idea_votes',
  'goals', 'checkins',
];

function promoteIfNeeded(db, leavingId) {
  const otherAdmin = db.prepare(`
    SELECT id FROM users WHERE left_at IS NULL AND role = 'admin' AND id <> ? LIMIT 1
  `).get(Number(leavingId));
  if (otherAdmin) return null;
  const next = db.prepare(`
    SELECT id, display_name FROM users WHERE left_at IS NULL AND id <> ?
    ORDER BY COALESCE(joined_at, created_at), id LIMIT 1
  `).get(Number(leavingId));
  if (!next) return null;
  db.prepare("UPDATE users SET role = 'admin', updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?").run(Number(next.id));
  return Number(next.id);
}

export function registerHouseholdRoutes(router) {
  router.get('/api/v1/household/invites/:token', (ctx) => {
    const invite = verifyInvite(ctx.db, ctx.params.token);
    const rules = ctx.rules;
    const inviter = memberById(ctx.db, invite.created_by);
    return {
      data: {
        inviter_name: invite.inviter_name,
        expires_at: invite.expires_at,
        household_name: ctx.db.prepare('SELECT name FROM households WHERE id = 1').get().name,
        mode: {
          id: rules.id,
          labelKey: rules.labelKey,
          taglineKey: rules.taglineKey,
          setupTitleKey: rules.setupTitleKey,
          setupBodyKey: rules.setupBodyKey,
        },
        slots_left: Math.max(0, rules.permissions.maxMembers - activeMemberRows(ctx.db).length),
        invite_creator_still_active: Boolean(inviter && !inviter.left_at),
      },
    };
  });

  router.post('/api/v1/household/invites', (ctx) => {
    const user = requireAdminSurfaces(ctx);
    const rules = ctx.rules;
    if (!rules.invites.enabled) throw new HttpError(403, 'Invites are turned off for this household.', 'invites_disabled');
    const members = activeMemberRows(ctx.db);
    if (members.length >= rules.permissions.maxMembers) {
      throw new HttpError(409, 'This household is full.', 'household_full');
    }
    const invite = createInvite(ctx.db, user.id);
    return {
      data: {
        token: invite.token,
        path: `/join?invite=${encodeURIComponent(invite.token)}`,
        expires_at: invite.expires_at,
      },
    };
  });

  router.post('/api/v1/household/join', async (ctx) => {
    const limit = ctx.rateLimit(`join:${ctx.ip}`, 20, 15 * 60 * 1000);
    if (!limit.ok) throw new HttpError(429, 'Too many attempts. Please wait a few minutes.', 'rate_limited');
    const token = requireString(ctx.body.token, 'token', { min: 10, max: 200 });
    const username = requireString(ctx.body.username, 'username', { min: 3, max: 64 });
    if (!/^[a-zA-Z0-9._-]{3,64}$/.test(username)) {
      throw new HttpError(400, 'Username may contain letters, numbers, dots, hyphens and underscores.', 'invalid_input', { field: 'username' });
    }
    const displayName = requireString(ctx.body.display_name, 'display_name', { min: 1, max: 80 });
    const password = requireString(ctx.body.password, 'password', { min: 8, max: 200, trim: false });
    const hash = await hashPassword(password);

    const created = ctx.withTx(() => {
      const invite = verifyInvite(ctx.db, token);
      const rules = modeRules(ctx.db.prepare('SELECT mode FROM households WHERE id = 1').get().mode);
      const active = activeMemberRows(ctx.db);
      if (active.length >= rules.permissions.maxMembers) {
        throw new HttpError(409, 'This household is full.', 'household_full');
      }
      if (ctx.db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
        throw new HttpError(409, 'That username is taken. Choose another.', 'username_taken');
      }
      const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
      const info = ctx.db.prepare(`
        INSERT INTO users (username, display_name, password_hash, role, avatar_color, joined_at, left_at)
        VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), NULL)
      `).run(username, displayName, hash, rules.permissions.joinerRole, color);
      const used = ctx.db.prepare(`
        UPDATE invites SET used_by = ?, used_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE token_hash = ? AND used_at IS NULL
      `).run(Number(info.lastInsertRowid), invite.token_hash);
      if (Number(used.changes) !== 1) throw new HttpError(409, 'This invite has already been used.', 'invite_used');
      return ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(Number(info.lastInsertRowid));
    });

    const session = createSession(ctx.db, created.id);
    setSessionCookie(ctx.req, ctx.res, session);
    return {
      data: {
        user: capsuleUser(created),
        household: householdPayload(ctx.db, created, ctx.rules),
      },
    };
  });

  router.get('/api/v1/household', (ctx) => {
    const user = requireUser(ctx);
    const rows = activeMemberRows(ctx.db);
    return {
      data: {
        ...householdPayload(ctx.db, user, ctx.rules),
        members: rows.map(publicMember),
        can_invite: ctx.rules.invites.enabled && rows.length < ctx.rules.permissions.maxMembers,
      },
    };
  });

  router.patch('/api/v1/household', (ctx) => {
    requireAdminSurfaces(ctx);
    const name = requireString(ctx.body.name, 'name', { min: 1, max: 80 });
    ctx.db.prepare("UPDATE households SET name = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = 1").run(name);
    return { data: { ok: true, name } };
  });

  router.patch('/api/v1/household/checkins', (ctx) => {
    requireAdminSurfaces(ctx);
    if (typeof ctx.body.enabled !== 'boolean') throw new HttpError(400, 'enabled must be true or false.', 'invalid_input', { field: 'enabled' });
    ctx.db.prepare(`
      UPDATE households SET weekly_checkin_enabled = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = 1
    `).run(ctx.body.enabled ? 1 : 0);
    ctx.db.prepare(`
      INSERT INTO household_modules (module_key, enabled, updated_at)
      VALUES ('checkins', ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      ON CONFLICT(module_key) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at
    `).run(ctx.body.enabled ? 1 : 0);
    return { data: { enabled: ctx.body.enabled } };
  });

  router.get('/api/v1/household/members', (ctx) => {
    requireUser(ctx);
    return { data: activeMembers(ctx.db) };
  });

  router.post('/api/v1/household/members/:id/remove', (ctx) => {
    const actor = requireAdminSurfaces(ctx);
    if (!ctx.rules.permissions.canRemoveMembers) {
      throw new HttpError(403, 'Members manage their own membership in this household.', 'member_self_managed');
    }
    const id = Number(ctx.params.id);
    if (!Number.isInteger(id) || id < 1) throw new HttpError(400, 'Invalid member id.', 'invalid_input', { field: 'id' });
    if (id === Number(actor.id)) throw new HttpError(400, 'Use Leave household to leave your own account.', 'cannot_remove_self');
    const member = memberById(ctx.db, id);
    if (!member || member.left_at) throw new HttpError(404, 'Member not found.', 'member_not_found');
    const result = ctx.withTx(() => {
      ctx.db.prepare(`
        UPDATE users SET left_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
          updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
      `).run(id);
      ctx.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      return promoteIfNeeded(ctx.db, id);
    });
    return { data: { ok: true, member_id: id, promoted_user_id: result } };
  });

  router.post('/api/v1/household/leave', (ctx) => {
    const user = requireUser(ctx);
    const active = activeMemberRows(ctx.db);
    if (active.length <= 1) throw new HttpError(409, 'The last member cannot leave; invite someone first or delete the household.', 'last_member');
    const result = ctx.withTx(() => {
      ctx.db.prepare(`
        UPDATE users SET left_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
          updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
      `).run(user.id);
      ctx.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      return { promoted_user_id: promoteIfNeeded(ctx.db, user.id) };
    });
    destroyCurrentSession(ctx.db, user);
    clearSessionCookie(ctx.req, ctx.res);
    return { data: { ok: true, left_at: new Date().toISOString(), ...result } };
  });

  router.get('/api/v1/household/export', (ctx) => {
    requireAdminSurfaces(ctx);
    const out = { exported_at: new Date().toISOString(), schema_version: ctx.schemaVersion, data: {} };
    for (const table of EXPORT_TABLES) {
      if (table === 'users') {
        out.data.users = ctx.db.prepare(`
          SELECT id, username, display_name, role, avatar_color, joined_at, left_at, created_at, updated_at
          FROM users ORDER BY id
        `).all();
      } else if (table === 'journal_entries') {
        out.data.journal_entries = ctx.db.prepare(`
          SELECT * FROM journal_entries WHERE visibility = 'shared' OR created_by = ?
        `).all(ctx.user.id);
      } else {
        out.data[table] = ctx.db.prepare(`SELECT * FROM ${table}`).all();
      }
    }
    return { data: out };
  });

  router.delete('/api/v1/household', async (ctx) => {
    requireAdminSurfaces(ctx);
    const password = requireString(ctx.body.password, 'password', { min: 1, max: 200, trim: false });
    if (ctx.body.confirmation !== 'DELETE') {
      throw new HttpError(400, 'Type DELETE to confirm that every household record will be erased.', 'confirmation_required');
    }
    const ok = await verifyPassword(password, ctx.user.id ? ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(ctx.user.id).password_hash : '');
    if (!ok) throw new HttpError(403, 'That password is not correct.', 'invalid_credentials');
    ctx.withTx(() => {
      for (const table of [
        'idea_votes', 'together_ideas', 'goals', 'checkins', 'important_dates', 'journal_entries', 'memories',
        'settlements', 'bill_charges', 'bill_shares', 'bills', 'chore_swaps', 'chore_completions', 'chores',
        'supplies', 'shopping_items', 'calendar_events', 'notes', 'house_info', 'household_modules',
        'invites', 'sessions', 'bootstrap_tokens', 'users',
      ]) ctx.db.prepare(`DELETE FROM ${table}`).run();
      ctx.db.prepare(`
        UPDATE households SET name = 'Our home', mode = 'roommates', weekly_checkin_enabled = 0,
          updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = 1
      `).run();
      ctx.db.prepare('INSERT INTO house_info (id) VALUES (1)').run();
    });
    clearSessionCookie(ctx.req, ctx.res);
    return { data: { ok: true } };
  });
}

export function optionalDisplayName(value, field = 'display_name') {
  return optionalString(value, field, { max: 80 });
}
