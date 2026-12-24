/** Shared household calendar. */
import { HttpError, optionalString, requireInt, requireString } from '../lib/http.js';
import { parseDateOnly } from '../lib/http.js';
import { requireModule, requireUser } from './helpers.js';

export function normalizeDateTime(value, field, { dateOnly = false } = {}) {
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, `${field} is required.`, 'invalid_input', { field });
  const text = value.trim();
  if (dateOnly) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new HttpError(400, `${field} must use YYYY-MM-DD.`, 'invalid_input', { field });
    return parseDateOnly(text, field);
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d{1,3})?(Z|[+-]\d{2}:?\d{2})?$/.test(text)) {
    throw new HttpError(400, `${field} must be an ISO date-time.`, 'invalid_input', { field });
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) throw new HttpError(400, `${field} is not a real date-time.`, 'invalid_input', { field });
  return parsed.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function publicEvent(row) {
  return {
    id: Number(row.id),
    title: row.title,
    starts_at: row.starts_at,
    ends_at: row.ends_at || null,
    all_day: Number(row.all_day) === 1,
    notes: row.notes || null,
    created_by: Number(row.created_by),
    created_by_name: row.created_by_name || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function readEvent(db, id) {
  return db.prepare(`
    SELECT e.*, u.display_name AS created_by_name
    FROM calendar_events e JOIN users u ON u.id = e.created_by
    WHERE e.id = ?
  `).get(Number(id));
}

export function registerCalendarRoutes(router) {
  router.get('/api/v1/calendar', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'calendar');
    const limit = ctx.query.limit ? requireInt(ctx.query.limit, 'limit', { min: 1, max: 500 }) : 200;
    const rows = ctx.db.prepare(`
      SELECT e.*, u.display_name AS created_by_name
      FROM calendar_events e JOIN users u ON u.id = e.created_by
      ORDER BY e.starts_at, e.id LIMIT ?
    `).all(limit);
    return { data: rows.map(publicEvent) };
  });

  router.post('/api/v1/calendar', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'calendar');
    const title = requireString(ctx.body.title, 'title', { min: 1, max: 140 });
    const allDay = ctx.body.all_day === true;
    const startsAt = normalizeDateTime(ctx.body.starts_at, 'starts_at', { dateOnly: allDay });
    const endsAt = ctx.body.ends_at ? normalizeDateTime(ctx.body.ends_at, 'ends_at', { dateOnly: allDay }) : null;
    if (endsAt && endsAt < startsAt) throw new HttpError(400, 'ends_at cannot be before starts_at.', 'invalid_input', { field: 'ends_at' });
    const notes = optionalString(ctx.body.notes, 'notes', { max: 2000 });
    const info = ctx.db.prepare(`
      INSERT INTO calendar_events (title, starts_at, ends_at, all_day, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(title, startsAt, endsAt, allDay ? 1 : 0, notes, ctx.user.id);
    return { data: publicEvent(readEvent(ctx.db, Number(info.lastInsertRowid))) };
  });

  router.patch('/api/v1/calendar/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'calendar');
    const current = ctx.db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Event not found.', 'event_not_found');
    const allDay = ctx.body.all_day !== undefined ? ctx.body.all_day === true : Number(current.all_day) === 1;
    const title = ctx.body.title !== undefined ? requireString(ctx.body.title, 'title', { min: 1, max: 140 }) : current.title;
    const startsAt = ctx.body.starts_at !== undefined ? normalizeDateTime(ctx.body.starts_at, 'starts_at', { dateOnly: allDay }) : current.starts_at;
    const endsAt = ctx.body.ends_at !== undefined
      ? (ctx.body.ends_at ? normalizeDateTime(ctx.body.ends_at, 'ends_at', { dateOnly: allDay }) : null)
      : current.ends_at;
    if (endsAt && endsAt < startsAt) throw new HttpError(400, 'ends_at cannot be before starts_at.', 'invalid_input', { field: 'ends_at' });
    const notes = ctx.body.notes !== undefined ? optionalString(ctx.body.notes, 'notes', { max: 2000 }) : current.notes;
    ctx.db.prepare(`
      UPDATE calendar_events SET title = ?, starts_at = ?, ends_at = ?, all_day = ?, notes = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
    `).run(title, startsAt, endsAt, allDay ? 1 : 0, notes, Number(current.id));
    return { data: publicEvent(readEvent(ctx.db, current.id)) };
  });

  router.delete('/api/v1/calendar/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'calendar');
    const current = ctx.db.prepare('SELECT id FROM calendar_events WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Event not found.', 'event_not_found');
    ctx.db.prepare('DELETE FROM calendar_events WHERE id = ?').run(Number(current.id));
    return { data: { ok: true } };
  });
}
