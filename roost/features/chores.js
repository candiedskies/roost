/** Chores, completion history, swap requests and fairness shares. */
import { HttpError, optionalString, requireInt, requireString } from '../lib/http.js';
import { addDays, todayUtc } from '../lib/dates.js';
import {
  activeMemberRows, memberById, requireActiveMember, requireModule, requireUser,
} from './helpers.js';

const CADENCES = new Set(['once', 'weekly', 'monthly']);

function rotationEnabled(value, cadence) {
  if (value !== undefined && typeof value !== 'boolean') {
    throw new HttpError(400, 'Rotation must be on or off.', 'invalid_rotation');
  }
  return cadence !== 'once' && value ? 1 : 0;
}

function nextMember(db, after = 0) {
  return db.prepare(`
    SELECT id FROM users WHERE left_at IS NULL ORDER BY id <= ?, id LIMIT 1
  `).get(after)?.id ?? null;
}

function publicChore(row) {
  return {
    rotating: Boolean(row.rotating),
    id: Number(row.id),
    title: row.title,
    points: Number(row.points),
    cadence: row.cadence,
    assigned_user_id: row.assigned_user_id === null ? null : Number(row.assigned_user_id),
    assigned_name: row.assigned_name || null,
    archived: Number(row.archived) === 1,
    created_by: Number(row.created_by),
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_completed_at: row.last_completed_at || null,
  };
}

function readChore(db, id) {
  return db.prepare(`
    SELECT c.*, u.display_name AS assigned_name,
           (SELECT MAX(cc.completed_at) FROM chore_completions cc WHERE cc.chore_id = c.id) AS last_completed_at
    FROM chores c LEFT JOIN users u ON u.id = c.assigned_user_id
    WHERE c.id = ?
  `).get(Number(id));
}

function fairnessWindow(db, today, days, key) {
  const from = addDays(today, -(days - 1));
  const rows = db.prepare(`
    SELECT cc.completed_by AS user_id, SUM(cc.points) AS points, COUNT(*) AS completions
    FROM chore_completions cc
    WHERE substr(cc.completed_at, 1, 10) >= ? AND substr(cc.completed_at, 1, 10) <= ?
    GROUP BY cc.completed_by
  `).all(from, today);
  const byUser = new Map(rows.map((row) => [Number(row.user_id), row]));
  const users = db.prepare(`
    SELECT id, display_name, role, avatar_color, joined_at, left_at FROM users
    WHERE left_at IS NULL OR id IN (SELECT DISTINCT completed_by FROM chore_completions)
    ORDER BY display_name COLLATE NOCASE, id
  `).all();
  const total = rows.reduce((sum, row) => sum + Number(row.points), 0);
  const people = users.map((user) => {
    const id = Number(user.id);
    const points = Number(byUser.get(id)?.points || 0);
    return {
      user_id: id,
      display_name: user.display_name,
      active: user.left_at === null,
      points,
      completions: Number(byUser.get(id)?.completions || 0),
      share: total > 0 ? points / total : 0,
      share_percent: total > 0 ? Math.round((points * 1000) / total) / 10 : 0,
    };
  });
  return { key, from, to: today, days, total_points: total, people };
}

export function registerChoresRoutes(router) {
  router.get('/api/v1/chores', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'chores');
    const includeArchived = ctx.query.include_archived === '1';
    const rows = ctx.db.prepare(`
      SELECT c.*, u.display_name AS assigned_name,
             (SELECT MAX(cc.completed_at) FROM chore_completions cc WHERE cc.chore_id = c.id) AS last_completed_at
      FROM chores c LEFT JOIN users u ON u.id = c.assigned_user_id
      ${includeArchived ? '' : 'WHERE c.archived = 0'}
      ORDER BY c.title COLLATE NOCASE, c.id
    `).all();
    return { data: rows.map(publicChore) };
  });

  router.post('/api/v1/chores', (ctx) => {
    const actor = requireUser(ctx);
    requireModule(ctx, 'chores');
    const title = requireString(ctx.body.title, 'title', { min: 1, max: 140 });
    const points = ctx.body.points === undefined ? 1 : requireInt(ctx.body.points, 'points', { min: 1, max: 100 });
    const cadence = requireString(ctx.body.cadence || 'weekly', 'cadence', { min: 1, max: 10 });
    if (!CADENCES.has(cadence)) throw new HttpError(400, 'cadence must be once, weekly or monthly.', 'invalid_input', { field: 'cadence' });
    const assigned = ctx.body.assigned_user_id === undefined || ctx.body.assigned_user_id === null
      ? null
      : Number(requireActiveMember(ctx.db, ctx.body.assigned_user_id, 'assigned_user_id').id);
    const rotating = rotationEnabled(ctx.body.rotating, cadence);
    const info = ctx.db.prepare(`
      INSERT INTO chores (title, points, cadence, assigned_user_id, created_by, rotating) VALUES (?, ?, ?, ?, ?, ?)
    `).run(title, points, cadence, assigned ?? (rotating ? nextMember(ctx.db) : null), actor.id, rotating);
    return { data: publicChore(readChore(ctx.db, Number(info.lastInsertRowid))) };
  });

  router.patch('/api/v1/chores/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'chores');
    const current = readChore(ctx.db, ctx.params.id);
    if (!current) throw new HttpError(404, 'Chore not found.', 'chore_not_found');
    const title = ctx.body.title !== undefined ? requireString(ctx.body.title, 'title', { min: 1, max: 140 }) : current.title;
    const points = ctx.body.points !== undefined ? requireInt(ctx.body.points, 'points', { min: 1, max: 100 }) : Number(current.points);
    const cadence = ctx.body.cadence !== undefined ? requireString(ctx.body.cadence, 'cadence', { min: 1, max: 10 }) : current.cadence;
    if (!CADENCES.has(cadence)) throw new HttpError(400, 'cadence must be once, weekly or monthly.', 'invalid_input', { field: 'cadence' });
    const assigned = ctx.body.assigned_user_id !== undefined
      ? (ctx.body.assigned_user_id === null ? null : Number(requireActiveMember(ctx.db, ctx.body.assigned_user_id, 'assigned_user_id').id))
      : (current.assigned_user_id === null ? null : Number(current.assigned_user_id));
    const archived = ctx.body.archived !== undefined ? (ctx.body.archived ? 1 : 0) : Number(current.archived);
    const rotating = rotationEnabled(ctx.body.rotating ?? Boolean(current.rotating), cadence);
    const assignee = assigned ?? (rotating ? nextMember(ctx.db) : null);
    ctx.db.prepare(`
      UPDATE chores SET title = ?, points = ?, cadence = ?, assigned_user_id = ?, archived = ?, rotating = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
    `).run(title, points, cadence, assignee, archived, rotating, Number(current.id));
    return { data: publicChore(readChore(ctx.db, current.id)) };
  });

  router.delete('/api/v1/chores/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'chores');
    const current = readChore(ctx.db, ctx.params.id);
    if (!current) throw new HttpError(404, 'Chore not found.', 'chore_not_found');
    ctx.db.prepare("UPDATE chores SET archived = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?").run(Number(current.id));
    return { data: { ok: true, archived: true } };
  });

  router.post('/api/v1/chores/:id/complete', (ctx) => {
    const actor = requireUser(ctx);
    requireModule(ctx, 'chores');
    const chore = readChore(ctx.db, ctx.params.id);
    if (!chore) throw new HttpError(404, 'Chore not found.', 'chore_not_found');
    if (Number(chore.archived) === 1) throw new HttpError(409, 'That chore is archived.', 'chore_archived');
    const note = optionalString(ctx.body.note, 'note', { max: 300 });
    const info = ctx.withTx(() => {
      const completion = ctx.db.prepare(`
        INSERT INTO chore_completions (chore_id, completed_by, points, note) VALUES (?, ?, ?, ?)
      `).run(Number(chore.id), actor.id, Number(chore.points), note);
      if (chore.rotating) {
        ctx.db.prepare(`
          UPDATE chores SET assigned_user_id = ?, updated_at = ? WHERE id = ?
        `).run(nextMember(ctx.db, chore.assigned_user_id ?? 0), ctx.now, chore.id);
      }
      return completion;
    });
    const row = ctx.db.prepare(`
      SELECT cc.*, c.title AS chore_title, u.display_name AS completed_by_name
      FROM chore_completions cc JOIN chores c ON c.id = cc.chore_id JOIN users u ON u.id = cc.completed_by
      WHERE cc.id = ?
    `).get(Number(info.lastInsertRowid));
    return {
      data: {
        id: Number(row.id), chore_id: Number(row.chore_id), chore_title: row.chore_title,
        completed_by: Number(row.completed_by), completed_by_name: row.completed_by_name,
        completed_at: row.completed_at, points: Number(row.points), note: row.note || null,
      },
    };
  });

  router.get('/api/v1/chores/completions', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'chores');
    const limit = ctx.query.limit ? requireInt(ctx.query.limit, 'limit', { min: 1, max: 200 }) : 60;
    const rows = ctx.db.prepare(`
      SELECT cc.*, c.title AS chore_title, u.display_name AS completed_by_name
      FROM chore_completions cc JOIN chores c ON c.id = cc.chore_id JOIN users u ON u.id = cc.completed_by
      ORDER BY cc.completed_at DESC, cc.id DESC LIMIT ?
    `).all(limit);
    return {
      data: rows.map((row) => ({
        id: Number(row.id), chore_id: Number(row.chore_id), chore_title: row.chore_title,
        completed_by: Number(row.completed_by), completed_by_name: row.completed_by_name,
        completed_at: row.completed_at, points: Number(row.points), note: row.note || null,
      })),
    };
  });

  router.get('/api/v1/fairness', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'chores');
    const today = ctx.today || todayUtc();
    return {
      data: {
        month: fairnessWindow(ctx.db, today, 30, 'month'),
        quarter: fairnessWindow(ctx.db, today, 90, 'quarter'),
      },
    };
  });

  router.get('/api/v1/chores/swaps', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'chores');
    const rows = ctx.db.prepare(`
      SELECT s.*, c.title AS chore_title,
             f.display_name AS from_name, t.display_name AS to_name
      FROM chore_swaps s
      JOIN chores c ON c.id = s.chore_id
      JOIN users f ON f.id = s.from_user_id
      JOIN users t ON t.id = s.to_user_id
      ORDER BY CASE s.status WHEN 'proposed' THEN 0 ELSE 1 END, s.created_at DESC, s.id DESC
      LIMIT 100
    `).all();
    return {
      data: rows.map((row) => ({
        id: Number(row.id), chore_id: Number(row.chore_id), chore_title: row.chore_title,
        from_user_id: Number(row.from_user_id), from_name: row.from_name,
        to_user_id: Number(row.to_user_id), to_name: row.to_name,
        status: row.status, created_at: row.created_at, resolved_at: row.resolved_at || null,
        can_accept: row.status === 'proposed' && Number(row.to_user_id) === Number(ctx.user.id),
        can_decline: row.status === 'proposed' && [Number(row.to_user_id), Number(row.from_user_id)].includes(Number(ctx.user.id)),
      })),
    };
  });

  router.post('/api/v1/chores/:id/swaps', (ctx) => {
    const actor = requireUser(ctx);
    requireModule(ctx, 'chores');
    const chore = readChore(ctx.db, ctx.params.id);
    if (!chore) throw new HttpError(404, 'Chore not found.', 'chore_not_found');
    if (Number(chore.archived) === 1) throw new HttpError(409, 'That chore is archived.', 'chore_archived');
    if (chore.assigned_user_id === null || Number(chore.assigned_user_id) !== Number(actor.id)) {
      throw new HttpError(403, 'Only the person assigned to this chore can ask to swap it.', 'not_assigned');
    }
    const to = requireActiveMember(ctx.db, ctx.body.to_user_id, 'to_user_id');
    if (Number(to.id) === Number(actor.id)) throw new HttpError(400, 'Choose someone else to swap with.', 'invalid_input', { field: 'to_user_id' });
    const pending = ctx.db.prepare("SELECT id FROM chore_swaps WHERE chore_id = ? AND status = 'proposed'").get(Number(chore.id));
    if (pending) throw new HttpError(409, 'This chore already has a swap waiting for an answer.', 'swap_pending');
    const info = ctx.db.prepare(`
      INSERT INTO chore_swaps (chore_id, from_user_id, to_user_id) VALUES (?, ?, ?)
    `).run(Number(chore.id), actor.id, Number(to.id));
    return { data: { id: Number(info.lastInsertRowid), status: 'proposed' } };
  });

  router.post('/api/v1/chores/swaps/:id/accept', (ctx) => {
    const actor = requireUser(ctx);
    requireModule(ctx, 'chores');
    const swap = ctx.db.prepare('SELECT * FROM chore_swaps WHERE id = ?').get(Number(ctx.params.id));
    if (!swap) throw new HttpError(404, 'Swap request not found.', 'swap_not_found');
    if (swap.status !== 'proposed') throw new HttpError(409, 'That swap is already settled.', 'swap_closed');
    if (Number(swap.to_user_id) !== Number(actor.id)) throw new HttpError(403, 'Only the person asked can accept this swap.', 'swap_forbidden');
    const target = requireActiveMember(ctx.db, swap.to_user_id, 'to_user_id');
    const chore = readChore(ctx.db, swap.chore_id);
    if (!chore || Number(chore.archived) === 1) throw new HttpError(409, 'That chore is no longer active.', 'chore_archived');
    ctx.withTx(() => {
      const changed = ctx.db.prepare(`
        UPDATE chore_swaps SET status = 'accepted', resolved_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE id = ? AND status = 'proposed'
      `).run(Number(swap.id));
      if (Number(changed.changes) !== 1) throw new HttpError(409, 'That swap is already settled.', 'swap_closed');
      ctx.db.prepare(`
        UPDATE chores SET assigned_user_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
      `).run(Number(target.id), Number(swap.chore_id));
    });
    return { data: { ok: true, status: 'accepted', chore_id: Number(swap.chore_id), assigned_user_id: Number(target.id) } };
  });

  router.post('/api/v1/chores/swaps/:id/decline', (ctx) => {
    const actor = requireUser(ctx);
    requireModule(ctx, 'chores');
    const swap = ctx.db.prepare('SELECT * FROM chore_swaps WHERE id = ?').get(Number(ctx.params.id));
    if (!swap) throw new HttpError(404, 'Swap request not found.', 'swap_not_found');
    if (swap.status !== 'proposed') throw new HttpError(409, 'That swap is already settled.', 'swap_closed');
    if (![Number(swap.to_user_id), Number(swap.from_user_id)].includes(Number(actor.id))) {
      throw new HttpError(403, 'Only the two people in this swap can decline it.', 'swap_forbidden');
    }
    ctx.db.prepare(`
      UPDATE chore_swaps SET status = 'declined', resolved_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
      WHERE id = ? AND status = 'proposed'
    `).run(Number(swap.id));
    return { data: { ok: true, status: 'declined' } };
  });
}
