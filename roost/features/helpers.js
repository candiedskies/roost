/** Shared request guards and response shapes for Roost features. */
import { HttpError } from '../lib/http.js';
import { canUseAdminSurfaces, publicMode } from '../mode.js';

export function requireUser(ctx) {
  if (!ctx.user) throw new HttpError(401, 'Please sign in to continue.', 'auth_required');
  return ctx.user;
}

export function requireAdminSurfaces(ctx) {
  const user = requireUser(ctx);
  if (!canUseAdminSurfaces(ctx.rules, user)) {
    throw new HttpError(403, 'Only an administrator can do that.', 'admin_required');
  }
  return user;
}

export function requireAdminMember(ctx) {
  const user = requireUser(ctx);
  if (user.role !== 'admin') throw new HttpError(403, 'Only an administrator can do that.', 'admin_required');
  return user;
}

export function moduleEnabled(db, moduleKey) {
  const row = db.prepare('SELECT enabled FROM household_modules WHERE module_key = ?').get(moduleKey);
  return row ? Number(row.enabled) === 1 : true;
}

export function requireModule(ctx, moduleKey) {
  if (!moduleEnabled(ctx.db, moduleKey)) {
    throw new HttpError(403, 'This part of the household app is turned off.', 'module_disabled', { module: moduleKey });
  }
}

export function householdModules(db) {
  return db.prepare('SELECT module_key, enabled FROM household_modules ORDER BY module_key').all()
    .map((row) => ({ key: row.module_key, enabled: Number(row.enabled) === 1 }));
}

export function householdPayload(db, user, rules) {
  const household = db.prepare('SELECT * FROM households WHERE id = 1').get();
  const modules = householdModules(db);
  return {
    id: 1,
    name: household.name,
    mode_id: household.mode,
    mode: publicMode(rules),
    role: user.role,
    is_admin: user.role === 'admin',
    admin_surfaces: canUseAdminSurfaces(rules, user),
    weekly_checkin_enabled: Number(household.weekly_checkin_enabled) === 1,
    modules,
    enabled_modules: modules.filter((m) => m.enabled).map((m) => m.key),
  };
}

export function publicMember(row) {
  return {
    id: Number(row.id),
    display_name: row.display_name,
    role: row.role,
    avatar_color: row.avatar_color,
    joined_at: row.joined_at,
    left_at: row.left_at ?? null,
  };
}

export function activeMembers(db) {
  return db.prepare(`
    SELECT id, display_name, role, avatar_color, joined_at, left_at
    FROM users WHERE left_at IS NULL ORDER BY COALESCE(joined_at, created_at), id
  `).all().map(publicMember);
}

export function activeMemberRows(db) {
  return db.prepare(`
    SELECT id, display_name, role, avatar_color, joined_at, left_at
    FROM users WHERE left_at IS NULL ORDER BY COALESCE(joined_at, created_at), id
  `).all();
}

export function memberById(db, id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
}

export function requireActiveMember(db, id, field = 'user_id') {
  const member = memberById(db, id);
  if (!member || member.left_at) {
    throw new HttpError(400, `${field} must name an active household member.`, 'invalid_member', { field });
  }
  return member;
}

export function assertStringArray(value, field) {
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) {
    throw new HttpError(400, `${field} must be a list of text values.`, 'invalid_input', { field });
  }
  return value;
}
