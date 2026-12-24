/** Mode-composed dashboard. Card order comes from mode rules, never feature branches. */
import { addDays, daysUntil, nextYearlyOccurrence, shiftPeriod, weekStart } from '../lib/dates.js';
import { moduleEnabled, requireUser } from './helpers.js';
import { statementForPeriod, billOccurrences } from './money.js';

function nextDueDate(db, today) {
  const bills = db.prepare('SELECT * FROM bills WHERE active = 1 ORDER BY id').all();
  const basePeriod = today.slice(0, 7);
  let best = null;
  for (const bill of bills) {
    for (let offset = 0; offset <= 12; offset++) {
      const period = shiftPeriod(basePeriod, offset);
      for (const due of billOccurrences(bill, period)) {
        if (due < today) continue;
        if (!best || due < best.due_date) best = {
          due_date: due, bill_name: bill.name, amount_cents: Number(bill.amount_cents), days_until: daysUntil(today, due),
        };
        break;
      }
      if (best && offset > 0) break;
    }
  }
  return best;
}

function cardStatement(ctx) {
  const period = ctx.today.slice(0, 7);
  const statement = statementForPeriod(ctx.db, period);
  const mine = statement.members.find((m) => Number(m.user_id) === Number(ctx.user.id));
  const peopleWithBalance = statement.members.filter(m => m.net_cents !== 0).length;
  return {
    type: 'statement', period,
    net_cents: mine ? Number(mine.net_cents) : 0,
    people_with_balance: peopleWithBalance,
  };
}

function cardChores(ctx) {
  const assigned = ctx.db.prepare(`
    SELECT id, title, points, cadence, assigned_user_id FROM chores
    WHERE archived = 0 AND assigned_user_id = ? ORDER BY title COLLATE NOCASE, id
  `).all(Number(ctx.user.id));
  return {
    type: 'chores', mine_count: assigned.length, points: assigned.reduce((s, c) => s + Number(c.points), 0),
    mine: assigned.slice(0, 5).map((c) => ({ id: Number(c.id), title: c.title, points: Number(c.points) })),
  };
}

function cardSupplies(db) {
  const total = Number(db.prepare('SELECT COUNT(*) AS n FROM supplies').get().n);
  const low = Number(db.prepare(`
    SELECT COUNT(*) AS n FROM supplies s
    WHERE NOT EXISTS (
      SELECT 1 FROM shopping_items i
      WHERE i.checked = 0 AND i.category = 'supplies' AND lower(i.name) = lower(s.name)
    )
  `).get().n);
  return { type: 'supplies', total, not_on_shopping_list: low };
}

function cardCalendar(ctx) {
  const row = ctx.db.prepare(`
    SELECT id, title, starts_at, all_day FROM calendar_events
    WHERE starts_at >= ? ORDER BY starts_at, id LIMIT 1
  `).get(ctx.now);
  const count = Number(ctx.db.prepare('SELECT COUNT(*) AS n FROM calendar_events WHERE starts_at >= ?').get(ctx.now).n);
  return {
    type: 'calendar', upcoming_count: count,
    next: row ? { id: Number(row.id), title: row.title, starts_at: row.starts_at, all_day: Number(row.all_day) === 1 } : null,
  };
}

function cardNotes(ctx) {
  const count = Number(ctx.db.prepare('SELECT COUNT(*) AS n FROM notes').get().n);
  const recent = ctx.db.prepare(`
    SELECT id, title, pinned, updated_at FROM notes ORDER BY pinned DESC, updated_at DESC, id DESC LIMIT 2
  `).all().map((n) => ({ id: Number(n.id), title: n.title || null, pinned: Number(n.pinned) === 1 }));
  return { type: 'notes', count, recent };
}

function cardCountdown(ctx) {
  const rows = ctx.db.prepare('SELECT * FROM important_dates').all();
  let best = null;
  for (const row of rows) {
    const recurs = Number(row.recurs_yearly) === 1;
    let next;
    if (recurs) next = nextYearlyOccurrence(row.event_date, ctx.today);
    else next = row.event_date >= ctx.today ? row.event_date : null;
    if (!next) continue;
    const days = daysUntil(ctx.today, next);
    if (!best || days < best.days_until) best = { id: Number(row.id), title: row.title, date: next, days_until: days };
  }
  return { type: 'countdown', next: best };
}

function cardOnThisDay(ctx) {
  const day = ctx.today.slice(5);
  const rows = ctx.db.prepare(`
    SELECT id, title, occurred_on FROM memories
    WHERE substr(occurred_on, 6, 5) = ? AND occurred_on < ? ORDER BY occurred_on DESC
  `).all(day, ctx.today);
  return {
    type: 'on_this_day', date: ctx.today, count: rows.length,
    memories: rows.slice(0, 3).map((r) => ({ id: Number(r.id), title: r.title, occurred_on: r.occurred_on })),
  };
}

function cardCheckin(ctx) {
  const household = ctx.db.prepare('SELECT weekly_checkin_enabled FROM households WHERE id = 1').get();
  const enabled = Number(household.weekly_checkin_enabled) === 1;
  if (!enabled) return { type: 'checkin', enabled: false, done: false, week_start: weekStart(ctx.today) };
  const week = weekStart(ctx.today);
  const row = ctx.db.prepare('SELECT id FROM checkins WHERE week_start = ? AND created_by = ?').get(week, ctx.user.id);
  return { type: 'checkin', enabled: true, done: Boolean(row), week_start: week };
}

function cardGoals(ctx) {
  const rows = ctx.db.prepare("SELECT * FROM goals WHERE status = 'open' ORDER BY created_at, id LIMIT 5").all();
  const count = Number(ctx.db.prepare("SELECT COUNT(*) AS n FROM goals WHERE status = 'open'").get().n);
  return {
    type: 'goals', open_count: count,
    goals: rows.map((r) => ({
      id: Number(r.id), title: r.title,
      progress_percent: Number(r.target_count) > 0 ? Math.min(100, Math.round((Number(r.current_count) * 1000) / Number(r.target_count)) / 10) : 0,
    })),
  };
}

export function registerDashboardRoutes(router) {
  router.get('/api/v1/dashboard', (ctx) => {
    const user = requireUser(ctx);
    const cards = [];
    for (const card of ctx.rules.dashboard) {
      if (card === 'statement') cards.push(cardStatement(ctx));
      else if (card === 'bills') {
        const bills = ctx.db.prepare('SELECT id, name, amount_cents, cadence FROM bills WHERE active = 1 ORDER BY name COLLATE NOCASE').all();
        cards.push({ type: 'bills', count: bills.length, next: nextDueDate(ctx.db, ctx.today), bills: bills.slice(0, 4).map((b) => ({ id: Number(b.id), name: b.name, amount_cents: Number(b.amount_cents), cadence: b.cadence })) });
      } else if (card === 'chores') {
        if (moduleEnabled(ctx.db, 'chores')) cards.push(cardChores(ctx));
      } else if (card === 'supplies') {
        if (moduleEnabled(ctx.db, 'supplies')) cards.push(cardSupplies(ctx.db));
      } else if (card === 'calendar') {
        if (moduleEnabled(ctx.db, 'calendar')) cards.push(cardCalendar(ctx));
      } else if (card === 'notes') {
        if (moduleEnabled(ctx.db, 'notes')) cards.push(cardNotes(ctx));
      } else if (card === 'countdown') {
        if (moduleEnabled(ctx.db, 'dates')) cards.push(cardCountdown(ctx));
      } else if (card === 'on_this_day') {
        if (moduleEnabled(ctx.db, 'memories')) cards.push(cardOnThisDay(ctx));
      } else if (card === 'checkin') {
        if (moduleEnabled(ctx.db, 'checkins')) cards.push(cardCheckin(ctx));
      } else if (card === 'goals') {
        if (moduleEnabled(ctx.db, 'goals')) cards.push(cardGoals(ctx));
      }
    }
    const household = ctx.db.prepare('SELECT name, mode FROM households WHERE id = 1').get();
    return {
      data: {
        household: { name: household.name, mode_id: household.mode },
        user: { id: Number(user.id), display_name: user.display_name },
        date: ctx.today,
        week_start: weekStart(ctx.today),
        cards,
      },
    };
  });
}
