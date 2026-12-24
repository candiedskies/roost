/** Relationship mode beta: dates, journal, memories, ideas, goals and check-ins. */
import { HttpError, optionalString, parseDateOnly, requireInt, requireString } from '../lib/http.js';
import { daysUntil, nextYearlyOccurrence, weekStart } from '../lib/dates.js';
import { moduleEnabled, requireModule, requireUser } from './helpers.js';
import { normalizeDateTime } from './calendar.js';

function publicCheckin(row) {
  return {
    id: Number(row.id), week_start: row.week_start, note: row.note || '',
    challenge: row.challenge || '', next_week: row.next_week || '',
    created_by: Number(row.created_by), created_by_name: row.created_by_name || null,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}

const MOODS = new Set(['great', 'good', 'okay', 'low', 'rough']);
const IDEA_STATUSES = new Set(['open', 'done', 'archived']);
const GOAL_STATUSES = new Set(['open', 'done', 'archived']);
const MAX_PHOTO_BYTES = 1_500_000;

function parseMood(value) {
  if (value === undefined || value === null || value === '') return null;
  const mood = String(value);
  if (!MOODS.has(mood)) throw new HttpError(400, 'mood must be great, good, okay, low or rough.', 'invalid_input', { field: 'mood' });
  return mood;
}

function validatePhotoData(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new HttpError(400, 'photo must be an image data URL.', 'invalid_input', { field: 'photo' });
  const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/.exec(value);
  if (!match) throw new HttpError(400, 'photo must be a PNG, JPEG, WebP or GIF data URL.', 'invalid_input', { field: 'photo' });
  const base64 = match[2].replace(/\s+/g, '');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > MAX_PHOTO_BYTES) throw new HttpError(413, 'photo is too large (limit 1.5 MB).', 'photo_too_large');
  return `data:image/${match[1]};base64,${base64}`;
}

function publicDate(row, today) {
  const recurs = Number(row.recurs_yearly) === 1;
  const next = recurs ? nextYearlyOccurrence(row.event_date, today) : (row.event_date >= today ? row.event_date : null);
  return {
    id: Number(row.id), title: row.title, event_date: row.event_date,
    recurs_yearly: recurs, notes: row.notes || null,
    next_occurrence: next,
    days_until: next ? daysUntil(today, next) : null,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}

function journalVisibility(value) {
  if (value !== 'shared' && value !== 'private') {
    throw new HttpError(400, 'Choose shared or private.', 'invalid_visibility');
  }
  return value;
}

function ownEntry(ctx) {
  const entry = ctx.db.prepare('SELECT * FROM journal_entries WHERE id = ? AND created_by = ?')
    .get(Number(ctx.params.id), ctx.user.id);
  if (!entry) throw new HttpError(404, 'Journal entry not found.', 'journal_not_found');
  return entry;
}

function publicJournal(row) {
  return {
    visibility: row.visibility,
    id: Number(row.id), entry_date: row.entry_date, title: row.title, body: row.body || '',
    mood: row.mood || null, has_photo: Boolean(row.photo_data),
    photo: row.photo_data || null,
    created_by: Number(row.created_by), created_by_name: row.created_by_name || null,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}

function publicMemory(row) {
  return {
    id: Number(row.id), title: row.title, body: row.body || '', occurred_on: row.occurred_on,
    photo: row.photo_data || null,
    created_by: Number(row.created_by), created_by_name: row.created_by_name || null,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}

function ideaWithVotes(db, idea, userId) {
  const votes = db.prepare(`
    SELECT COALESCE(SUM(vote), 0) AS score,
           COALESCE(SUM(CASE WHEN vote = 1 THEN 1 ELSE 0 END), 0) AS upvotes,
           COALESCE(SUM(CASE WHEN vote = -1 THEN 1 ELSE 0 END), 0) AS downvotes
    FROM idea_votes WHERE idea_id = ?
  `).get(Number(idea.id));
  const mine = db.prepare('SELECT vote FROM idea_votes WHERE idea_id = ? AND user_id = ?').get(Number(idea.id), Number(userId));
  return {
    id: Number(idea.id), title: idea.title, notes: idea.notes || null, status: idea.status,
    event_id: idea.event_id ?? null,
    proposed_by: Number(idea.proposed_by), proposed_by_name: idea.proposed_by_name || null,
    score: Number(votes.score), upvotes: Number(votes.upvotes), downvotes: Number(votes.downvotes),
    my_vote: mine ? Number(mine.vote) : 0,
    created_at: idea.created_at, updated_at: idea.updated_at,
  };
}

function publicGoal(row) {
  const target = Number(row.target_count);
  const current = Number(row.current_count);
  return {
    id: Number(row.id), title: row.title, target_count: target, current_count: current,
    unit: row.unit, status: row.status,
    progress: target > 0 ? Math.min(1, current / target) : 0,
    progress_percent: target > 0 ? Math.min(100, Math.round((current * 1000) / target) / 10) : 0,
    created_by: Number(row.created_by), created_at: row.created_at, updated_at: row.updated_at,
  };
}

export function registerRelationshipRoutes(router) {
  // ---- Important dates ----
  router.get('/api/v1/relationship/dates', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'dates');
    const rows = ctx.db.prepare('SELECT * FROM important_dates ORDER BY event_date, id').all();
    return { data: rows.map((row) => publicDate(row, ctx.today)).sort((a, b) => {
      if (a.next_occurrence === null && b.next_occurrence === null) return a.title.localeCompare(b.title);
      if (a.next_occurrence === null) return 1;
      if (b.next_occurrence === null) return -1;
      return a.next_occurrence.localeCompare(b.next_occurrence) || a.title.localeCompare(b.title);
    }) };
  });

  router.post('/api/v1/relationship/dates', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'dates');
    const title = requireString(ctx.body.title, 'title', { min: 1, max: 120 });
    const eventDate = parseDateOnly(ctx.body.event_date, 'event_date');
    const recurs = ctx.body.recurs_yearly !== false ? 1 : 0;
    const notes = optionalString(ctx.body.notes, 'notes', { max: 2000 });
    const info = ctx.db.prepare(`
      INSERT INTO important_dates (title, event_date, recurs_yearly, notes, created_by) VALUES (?, ?, ?, ?, ?)
    `).run(title, eventDate, recurs, notes, ctx.user.id);
    const row = ctx.db.prepare('SELECT * FROM important_dates WHERE id = ?').get(Number(info.lastInsertRowid));
    return { data: publicDate(row, ctx.today) };
  });

  router.patch('/api/v1/relationship/dates/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'dates');
    const current = ctx.db.prepare('SELECT * FROM important_dates WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Date not found.', 'date_not_found');
    const title = ctx.body.title !== undefined ? requireString(ctx.body.title, 'title', { min: 1, max: 120 }) : current.title;
    const eventDate = ctx.body.event_date !== undefined ? parseDateOnly(ctx.body.event_date, 'event_date') : current.event_date;
    const recurs = ctx.body.recurs_yearly !== undefined ? (ctx.body.recurs_yearly ? 1 : 0) : Number(current.recurs_yearly);
    const notes = ctx.body.notes !== undefined ? optionalString(ctx.body.notes, 'notes', { max: 2000 }) : current.notes;
    ctx.db.prepare(`
      UPDATE important_dates SET title = ?, event_date = ?, recurs_yearly = ?, notes = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
    `).run(title, eventDate, recurs, notes, Number(current.id));
    return { data: publicDate(ctx.db.prepare('SELECT * FROM important_dates WHERE id = ?').get(Number(current.id)), ctx.today) };
  });

  router.delete('/api/v1/relationship/dates/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'dates');
    const current = ctx.db.prepare('SELECT id FROM important_dates WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Date not found.', 'date_not_found');
    ctx.db.prepare('DELETE FROM important_dates WHERE id = ?').run(Number(current.id));
    return { data: { ok: true } };
  });

  // ---- Shared journal ----
  router.get('/api/v1/relationship/journal', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'journal');
    const limit = ctx.query.limit ? requireInt(ctx.query.limit, 'limit', { min: 1, max: 100 }) : 50;
    const rows = ctx.db.prepare(`
      SELECT j.*, u.display_name AS created_by_name
      FROM journal_entries j JOIN users u ON u.id = j.created_by
      WHERE j.visibility = 'shared' OR j.created_by = ?
      ORDER BY j.entry_date DESC, j.id DESC LIMIT ?
    `).all(ctx.user.id, limit);
    return { data: rows.map(publicJournal) };
  });

  router.post('/api/v1/relationship/journal', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'journal');
    const entryDate = ctx.body.entry_date ? parseDateOnly(ctx.body.entry_date, 'entry_date') : ctx.today;
    const title = requireString(ctx.body.title, 'title', { min: 1, max: 140 });
    const body = ctx.body.body !== undefined ? requireString(ctx.body.body, 'body', { min: 0, max: 10000 }) : '';
    const mood = parseMood(ctx.body.mood);
    const photo = validatePhotoData(ctx.body.photo);
    const visibility = ctx.body.visibility === undefined ? 'shared' : journalVisibility(ctx.body.visibility);
    const info = ctx.db.prepare(`
      INSERT INTO journal_entries (entry_date, title, body, mood, photo_data, created_by, visibility) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(entryDate, title, body, mood, photo, ctx.user.id, visibility);
    const row = ctx.db.prepare(`
      SELECT j.*, u.display_name AS created_by_name FROM journal_entries j JOIN users u ON u.id = j.created_by WHERE j.id = ?
    `).get(Number(info.lastInsertRowid));
    return { data: publicJournal(row) };
  });

  router.patch('/api/v1/relationship/journal/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'journal');
    const current = ownEntry(ctx);
    const entryDate = ctx.body.entry_date !== undefined ? parseDateOnly(ctx.body.entry_date, 'entry_date') : current.entry_date;
    const title = ctx.body.title !== undefined ? requireString(ctx.body.title, 'title', { min: 1, max: 140 }) : current.title;
    const body = ctx.body.body !== undefined ? requireString(ctx.body.body, 'body', { min: 0, max: 10000 }) : current.body;
    const mood = ctx.body.mood !== undefined ? parseMood(ctx.body.mood) : current.mood;
    const photo = ctx.body.photo !== undefined ? validatePhotoData(ctx.body.photo) : current.photo_data;
    const visibility = ctx.body.visibility !== undefined ? journalVisibility(ctx.body.visibility) : current.visibility;
    ctx.db.prepare(`
      UPDATE journal_entries SET entry_date = ?, title = ?, body = ?, mood = ?, photo_data = ?, visibility = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
    `).run(entryDate, title, body, mood, photo, visibility, Number(current.id));
    const row = ctx.db.prepare(`
      SELECT j.*, u.display_name AS created_by_name FROM journal_entries j JOIN users u ON u.id = j.created_by WHERE j.id = ?
    `).get(Number(current.id));
    return { data: publicJournal(row) };
  });

  router.delete('/api/v1/relationship/journal/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'journal');
    const current = ownEntry(ctx);
    ctx.db.prepare('DELETE FROM journal_entries WHERE id = ?').run(Number(current.id));
    return { data: { ok: true } };
  });

  // ---- Memory timeline ----
  router.get('/api/v1/relationship/memories', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'memories');
    const rows = ctx.db.prepare(`
      SELECT m.*, u.display_name AS created_by_name
      FROM memories m JOIN users u ON u.id = m.created_by
      ORDER BY m.occurred_on DESC, m.id DESC
    `).all();
    return { data: rows.map(publicMemory) };
  });

  router.get('/api/v1/relationship/on-this-day', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'memories');
    const today = ctx.query.date ? parseDateOnly(ctx.query.date, 'date') : ctx.today;
    const day = today.slice(5);
    const rows = ctx.db.prepare(`
      SELECT m.*, u.display_name AS created_by_name
      FROM memories m JOIN users u ON u.id = m.created_by
      WHERE substr(m.occurred_on, 6, 5) = ? AND m.occurred_on < ?
      ORDER BY m.occurred_on DESC, m.id DESC
    `).all(day, today);
    return {
      data: { date: today, memories: rows.map((row) => ({ ...publicMemory(row), years_ago: Number(today.slice(0, 4)) - Number(row.occurred_on.slice(0, 4)) })) },
    };
  });

  router.post('/api/v1/relationship/memories', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'memories');
    const title = requireString(ctx.body.title, 'title', { min: 1, max: 140 });
    const body = ctx.body.body !== undefined ? requireString(ctx.body.body, 'body', { min: 0, max: 10000 }) : '';
    const occurredOn = parseDateOnly(ctx.body.occurred_on, 'occurred_on');
    const photo = validatePhotoData(ctx.body.photo);
    const info = ctx.db.prepare(`
      INSERT INTO memories (title, body, occurred_on, photo_data, created_by) VALUES (?, ?, ?, ?, ?)
    `).run(title, body, occurredOn, photo, ctx.user.id);
    return { data: publicMemory(ctx.db.prepare(`
      SELECT m.*, u.display_name AS created_by_name FROM memories m JOIN users u ON u.id = m.created_by WHERE m.id = ?
    `).get(Number(info.lastInsertRowid))) };
  });

  router.patch('/api/v1/relationship/memories/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'memories');
    const current = ctx.db.prepare('SELECT * FROM memories WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Memory not found.', 'memory_not_found');
    const title = ctx.body.title !== undefined ? requireString(ctx.body.title, 'title', { min: 1, max: 140 }) : current.title;
    const body = ctx.body.body !== undefined ? requireString(ctx.body.body, 'body', { min: 0, max: 10000 }) : current.body;
    const occurredOn = ctx.body.occurred_on !== undefined ? parseDateOnly(ctx.body.occurred_on, 'occurred_on') : current.occurred_on;
    const photo = ctx.body.photo !== undefined ? validatePhotoData(ctx.body.photo) : current.photo_data;
    ctx.db.prepare(`
      UPDATE memories SET title = ?, body = ?, occurred_on = ?, photo_data = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
    `).run(title, body, occurredOn, photo, Number(current.id));
    return { data: publicMemory(ctx.db.prepare(`
      SELECT m.*, u.display_name AS created_by_name FROM memories m JOIN users u ON u.id = m.created_by WHERE m.id = ?
    `).get(Number(current.id))) };
  });

  router.delete('/api/v1/relationship/memories/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'memories');
    const current = ctx.db.prepare('SELECT id FROM memories WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Memory not found.', 'memory_not_found');
    ctx.db.prepare('DELETE FROM memories WHERE id = ?').run(Number(current.id));
    return { data: { ok: true } };
  });

  // ---- Things to do together, with votes ----
  router.get('/api/v1/relationship/ideas', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'ideas');
    const rows = ctx.db.prepare(`
      SELECT i.*, u.display_name AS proposed_by_name
      FROM together_ideas i JOIN users u ON u.id = i.proposed_by
      WHERE i.status <> 'archived'
      ORDER BY i.created_at DESC, i.id DESC
    `).all();
    return { data: rows.map((row) => ideaWithVotes(ctx.db, row, ctx.user.id)) };
  });

  router.post('/api/v1/relationship/ideas', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'ideas');
    const title = requireString(ctx.body.title, 'title', { min: 1, max: 140 });
    const notes = optionalString(ctx.body.notes, 'notes', { max: 2000 });
    const info = ctx.db.prepare('INSERT INTO together_ideas (title, notes, proposed_by) VALUES (?, ?, ?)')
      .run(title, notes, ctx.user.id);
    const row = ctx.db.prepare(`
      SELECT i.*, u.display_name AS proposed_by_name FROM together_ideas i JOIN users u ON u.id = i.proposed_by WHERE i.id = ?
    `).get(Number(info.lastInsertRowid));
    return { data: ideaWithVotes(ctx.db, row, ctx.user.id) };
  });

  router.patch('/api/v1/relationship/ideas/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'ideas');
    const current = ctx.db.prepare('SELECT * FROM together_ideas WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Idea not found.', 'idea_not_found');
    const title = ctx.body.title !== undefined ? requireString(ctx.body.title, 'title', { min: 1, max: 140 }) : current.title;
    const notes = ctx.body.notes !== undefined ? optionalString(ctx.body.notes, 'notes', { max: 2000 }) : current.notes;
    let status = current.status;
    if (ctx.body.status !== undefined) {
      status = requireString(ctx.body.status, 'status', { min: 1, max: 20 });
      if (!IDEA_STATUSES.has(status)) throw new HttpError(400, 'status is not supported.', 'invalid_input', { field: 'status' });
    }
    ctx.db.prepare(`
      UPDATE together_ideas SET title = ?, notes = ?, status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
    `).run(title, notes, status, Number(current.id));
    const row = ctx.db.prepare(`
      SELECT i.*, u.display_name AS proposed_by_name FROM together_ideas i JOIN users u ON u.id = i.proposed_by WHERE i.id = ?
    `).get(Number(current.id));
    return { data: ideaWithVotes(ctx.db, row, ctx.user.id) };
  });

  router.post('/api/v1/relationship/ideas/:id/vote', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'ideas');
    const idea = ctx.db.prepare('SELECT * FROM together_ideas WHERE id = ?').get(Number(ctx.params.id));
    if (!idea) throw new HttpError(404, 'Idea not found.', 'idea_not_found');
    if (idea.status !== 'open') throw new HttpError(409, 'Voting is closed for this idea.', 'idea_closed');
    const vote = Number(ctx.body.vote);
    if (![1, -1, 0].includes(vote)) throw new HttpError(400, 'vote must be 1, -1 or 0.', 'invalid_input', { field: 'vote' });
    if (vote === 0) {
      ctx.db.prepare('DELETE FROM idea_votes WHERE idea_id = ? AND user_id = ?').run(Number(idea.id), ctx.user.id);
    } else {
      ctx.db.prepare(`
        INSERT INTO idea_votes (idea_id, user_id, vote) VALUES (?, ?, ?)
        ON CONFLICT(idea_id, user_id) DO UPDATE SET vote = excluded.vote, created_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
      `).run(Number(idea.id), ctx.user.id, vote);
    }
    const row = ctx.db.prepare(`
      SELECT i.*, u.display_name AS proposed_by_name FROM together_ideas i JOIN users u ON u.id = i.proposed_by WHERE i.id = ?
    `).get(Number(idea.id));
    return { data: ideaWithVotes(ctx.db, row, ctx.user.id) };
  });

  router.post('/api/v1/relationship/ideas/:id/schedule', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'ideas');
    requireModule(ctx, 'calendar');
    const startsAt = normalizeDateTime(ctx.body.starts_at, 'starts_at');
    return ctx.withTx(() => {
      const idea = ctx.db.prepare('SELECT * FROM together_ideas WHERE id = ?').get(Number(ctx.params.id));
      if (!idea) throw new HttpError(404, 'Idea not found.', 'idea_not_found');
      if (idea.status !== 'open' || idea.event_id) {
        throw new HttpError(409, 'This idea is already scheduled or closed.', 'idea_closed');
      }
      const event = ctx.db.prepare(`
        INSERT INTO calendar_events (title, starts_at, notes, created_by) VALUES (?, ?, ?, ?)
      `).run(idea.title, startsAt, idea.notes, ctx.user.id);
      ctx.db.prepare('UPDATE together_ideas SET event_id = ?, updated_at = ? WHERE id = ?')
        .run(event.lastInsertRowid, ctx.now, idea.id);
      return { data: { event_id: event.lastInsertRowid, starts_at: startsAt } };
    });
  });

  router.delete('/api/v1/relationship/ideas/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'ideas');
    const current = ctx.db.prepare('SELECT id FROM together_ideas WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Idea not found.', 'idea_not_found');
    ctx.db.prepare('DELETE FROM together_ideas WHERE id = ?').run(Number(current.id));
    return { data: { ok: true } };
  });

  // ---- Shared goals ----
  router.get('/api/v1/relationship/goals', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'goals');
    const rows = ctx.db.prepare("SELECT * FROM goals WHERE status <> 'archived' ORDER BY status, created_at, id").all();
    return { data: rows.map(publicGoal) };
  });

  router.post('/api/v1/relationship/goals', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'goals');
    const title = requireString(ctx.body.title, 'title', { min: 1, max: 140 });
    const target = requireInt(ctx.body.target_count, 'target_count', { min: 1, max: 1000000 });
    const unit = ctx.body.unit !== undefined ? requireString(ctx.body.unit, 'unit', { min: 1, max: 40 }) : 'times';
    const info = ctx.db.prepare('INSERT INTO goals (title, target_count, unit, created_by) VALUES (?, ?, ?, ?)')
      .run(title, target, unit, ctx.user.id);
    return { data: publicGoal(ctx.db.prepare('SELECT * FROM goals WHERE id = ?').get(Number(info.lastInsertRowid))) };
  });

  router.post('/api/v1/relationship/goals/:id/progress', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'goals');
    const current = ctx.db.prepare('SELECT * FROM goals WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Goal not found.', 'goal_not_found');
    let next;
    if (ctx.body.delta !== undefined) {
      const delta = requireInt(ctx.body.delta, 'delta', { min: -1000000, max: 1000000 });
      next = Math.max(0, Number(current.current_count) + delta);
    } else {
      next = requireInt(ctx.body.current_count, 'current_count', { min: 0, max: 1000000 });
    }
    const done = next >= Number(current.target_count);
    const status = done ? 'done' : 'open';
    ctx.db.prepare(`
      UPDATE goals SET current_count = ?, status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
    `).run(next, status, Number(current.id));
    return { data: publicGoal(ctx.db.prepare('SELECT * FROM goals WHERE id = ?').get(Number(current.id))) };
  });

  router.patch('/api/v1/relationship/goals/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'goals');
    const current = ctx.db.prepare('SELECT * FROM goals WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Goal not found.', 'goal_not_found');
    const title = ctx.body.title !== undefined ? requireString(ctx.body.title, 'title', { min: 1, max: 140 }) : current.title;
    const target = ctx.body.target_count !== undefined ? requireInt(ctx.body.target_count, 'target_count', { min: 1, max: 1000000 }) : Number(current.target_count);
    const unit = ctx.body.unit !== undefined ? requireString(ctx.body.unit, 'unit', { min: 1, max: 40 }) : current.unit;
    let status = current.status;
    if (ctx.body.status !== undefined) {
      status = requireString(ctx.body.status, 'status', { min: 1, max: 20 });
      if (!GOAL_STATUSES.has(status)) throw new HttpError(400, 'status is not supported.', 'invalid_input', { field: 'status' });
    }
    const currentCount = ctx.body.current_count !== undefined
      ? requireInt(ctx.body.current_count, 'current_count', { min: 0, max: 1000000 })
      : Number(current.current_count);
    const finalStatus = status === 'archived' ? 'archived' : (currentCount >= target ? 'done' : (status === 'done' ? 'done' : 'open'));
    ctx.db.prepare(`
      UPDATE goals SET title = ?, target_count = ?, current_count = ?, unit = ?, status = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
    `).run(title, target, currentCount, unit, finalStatus, Number(current.id));
    return { data: publicGoal(ctx.db.prepare('SELECT * FROM goals WHERE id = ?').get(Number(current.id))) };
  });

  router.delete('/api/v1/relationship/goals/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'goals');
    const current = ctx.db.prepare('SELECT id FROM goals WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Goal not found.', 'goal_not_found');
    ctx.db.prepare("UPDATE goals SET status = 'archived', updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?").run(Number(current.id));
    return { data: { ok: true, archived: true } };
  });

  // ---- Weekly check-in (off by default) ----
  router.get('/api/v1/relationship/checkins', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'checkins');
    const rows = ctx.db.prepare(`
      SELECT c.*, u.display_name AS created_by_name
      FROM checkins c JOIN users u ON u.id = c.created_by
      ORDER BY c.week_start DESC, c.id
    `).all();
    return { data: rows.map(publicCheckin), current_week: weekStart(ctx.today) };
  });

  router.post('/api/v1/relationship/checkins', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'checkins');
    const start = weekStart(ctx.today);
    const answers = {};
    for (const key of ['note', 'challenge', 'next_week']) {
      if (ctx.body[key] !== undefined) answers[key] = requireString(ctx.body[key], key, { min: 0, max: 4000 });
    }
    if (!Object.values(answers).some(Boolean)) throw new HttpError(400, 'Answer at least one question.', 'invalid_input');
    const existing = ctx.db.prepare('SELECT * FROM checkins WHERE week_start = ? AND created_by = ?').get(start, ctx.user.id);
    const row = ctx.withTx(() => {
      if (existing) {
        const merged = { ...existing, ...answers };
        ctx.db.prepare(`
          UPDATE checkins SET note = ?, challenge = ?, next_week = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
          WHERE id = ? AND created_by = ?
        `).run(merged.note, merged.challenge, merged.next_week, existing.id, ctx.user.id);
      } else {
        ctx.db.prepare(`
          INSERT INTO checkins (week_start, note, challenge, next_week, created_by) VALUES (?, ?, ?, ?, ?)
        `).run(start, answers.note ?? '', answers.challenge ?? '', answers.next_week ?? '', ctx.user.id);
      }
      return ctx.db.prepare(`
        SELECT c.*, u.display_name AS created_by_name FROM checkins c JOIN users u ON u.id = c.created_by
        WHERE c.week_start = ? AND c.created_by = ?
      `).get(start, ctx.user.id);
    });
    return { data: publicCheckin(row) };
  });
}

export function relationshipModuleEnabled(db) {
  return moduleEnabled(db, 'dates') || moduleEnabled(db, 'journal') || moduleEnabled(db, 'memories');
}
