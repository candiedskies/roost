/** Shared household notes. */
import { HttpError, optionalString, requireString } from '../lib/http.js';
import { requireModule, requireUser } from './helpers.js';

function publicNote(row) {
  return {
    id: Number(row.id),
    title: row.title || null,
    body: row.body || '',
    pinned: Number(row.pinned) === 1,
    created_by: Number(row.created_by),
    created_by_name: row.created_by_name || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function readNote(db, id) {
  return db.prepare(`
    SELECT n.*, u.display_name AS created_by_name
    FROM notes n JOIN users u ON u.id = n.created_by WHERE n.id = ?
  `).get(Number(id));
}

function noteFields(body, current = {}) {
  const title = body.title !== undefined ? optionalString(body.title, 'title', { max: 140 }) : (current.title ?? null);
  const text = body.body !== undefined ? requireString(body.body, 'body', { min: 0, max: 20000 }) : (current.body ?? '');
  const pinned = body.pinned !== undefined ? (body.pinned ? 1 : 0) : Number(current.pinned || 0);
  return { title, text, pinned };
}

export function registerNotesRoutes(router) {
  router.get('/api/v1/notes', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'notes');
    const rows = ctx.db.prepare(`
      SELECT n.*, u.display_name AS created_by_name
      FROM notes n JOIN users u ON u.id = n.created_by
      ORDER BY n.pinned DESC, n.updated_at DESC, n.id DESC
    `).all();
    return { data: rows.map(publicNote) };
  });

  router.post('/api/v1/notes', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'notes');
    const fields = noteFields(ctx.body);
    const info = ctx.db.prepare('INSERT INTO notes (title, body, pinned, created_by) VALUES (?, ?, ?, ?)')
      .run(fields.title, fields.text, fields.pinned, ctx.user.id);
    return { data: publicNote(readNote(ctx.db, Number(info.lastInsertRowid))) };
  });

  router.patch('/api/v1/notes/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'notes');
    const current = ctx.db.prepare('SELECT * FROM notes WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Note not found.', 'note_not_found');
    const fields = noteFields(ctx.body, current);
    ctx.db.prepare(`
      UPDATE notes SET title = ?, body = ?, pinned = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
    `).run(fields.title, fields.text, fields.pinned, Number(current.id));
    return { data: publicNote(readNote(ctx.db, current.id)) };
  });

  router.delete('/api/v1/notes/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'notes');
    const current = ctx.db.prepare('SELECT id FROM notes WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Note not found.', 'note_not_found');
    ctx.db.prepare('DELETE FROM notes WHERE id = ?').run(Number(current.id));
    return { data: { ok: true } };
  });
}
