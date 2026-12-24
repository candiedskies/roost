/** Roommate money: recurring bills, monthly shares, statements and settlements. */
import { HttpError, optionalString, parseDateOnly, parsePeriod, requireInt, requireString } from '../lib/http.js';
import {
  activeDaysInPeriod, addDays, daysInMonth, parseYmd, periodBounds, periodOf, todayUtc,
} from '../lib/dates.js';
import { allocateCents } from '../lib/money.js';
import {
  activeMemberRows, memberById, requireActiveMember, requireModule, requireUser,
} from './helpers.js';

const CADENCES = new Set(['weekly', 'fortnightly', 'monthly', 'quarterly', 'yearly']);
const SPLIT_RULES = new Set(['equal', 'percentage', 'custom', 'present_this_month']);

function normalizeAmountCents(body) {
  if (body.amount_cents !== undefined) return requireInt(body.amount_cents, 'amount_cents', { min: 1, max: 1000000000 });
  if (body.amount !== undefined) {
    const raw = typeof body.amount === 'number' ? body.amount.toFixed(2) : String(body.amount).trim();
    if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw new HttpError(400, 'amount must be an amount with at most two decimals.', 'invalid_input', { field: 'amount' });
    const cents = Math.round(Number(raw) * 100);
    if (!Number.isSafeInteger(cents) || cents <= 0) throw new HttpError(400, 'amount must be greater than zero.', 'invalid_input', { field: 'amount' });
    return cents;
  }
  throw new HttpError(400, 'amount_cents is required.', 'invalid_input', { field: 'amount_cents' });
}

function parseDueDay(value, cadence) {
  const day = requireInt(value, 'due_day', { min: 0, max: 31 });
  if (cadence === 'weekly' || cadence === 'fortnightly') {
    if (day > 6) throw new HttpError(400, 'due_day for a weekly bill is the weekday, 0 (Sunday) to 6 (Saturday).', 'invalid_input', { field: 'due_day' });
  } else if (day < 1 || day > 31) {
    throw new HttpError(400, 'due_day for this cadence must be between 1 and 31.', 'invalid_input', { field: 'due_day' });
  }
  return day;
}

/** All due dates of a bill that fall inside a YYYY-MM period. */
export function billOccurrences(bill, period) {
  if (!bill || Number(bill.active) !== 1) return [];
  const { start, end } = periodBounds(period);
  const startsOn = bill.starts_on;
  const endsOn = bill.ends_on || null;
  const inRange = (date) => date >= startsOn && (!endsOn || date <= endsOn) && date >= start && date <= end;
  const occurrences = [];

  if (bill.cadence === 'weekly' || bill.cadence === 'fortnightly') {
    const stepDays = bill.cadence === 'weekly' ? 7 : 14;
    const startDate = parseYmd(startsOn);
    const offset = (Number(bill.due_day) - startDate.getUTCDay() + 7) % 7;
    const first = addDays(startsOn, offset);
    for (let date = start; date <= end; date = addDays(date, 1)) {
      if (!inRange(date) || date < first) continue;
      const diff = Math.round((parseYmd(date).getTime() - parseYmd(first).getTime()) / 86400000);
      if (diff % stepDays === 0) occurrences.push(date);
    }
    return occurrences;
  }

  const [startYear, startMonth] = startsOn.slice(0, 7).split('-').map(Number);
  const [year, month] = period.split('-').map(Number);
  const monthDiff = (year - startYear) * 12 + (month - startMonth);
  if (monthDiff < 0) return [];
  let matches = false;
  if (bill.cadence === 'monthly') matches = true;
  else if (bill.cadence === 'quarterly') matches = monthDiff % 3 === 0;
  else if (bill.cadence === 'yearly') matches = monthDiff % 12 === 0;
  if (!matches) return [];
  const day = Math.min(Number(bill.due_day), daysInMonth(period));
  const due = `${period}-${String(day).padStart(2, '0')}`;
  if (inRange(due) && due >= start && due <= end) occurrences.push(due);
  return occurrences;
}

/** Active members and members who left part-way through the period. */
function membersForPeriod(db, period) {
  const { start, end } = periodBounds(period);
  return db.prepare(`
    SELECT id, username, display_name, role, avatar_color, joined_at, left_at
    FROM users
    WHERE COALESCE(substr(joined_at, 1, 10), '0000-00-00') <= ?
      AND (left_at IS NULL OR substr(left_at, 1, 10) >= ?)
    ORDER BY COALESCE(joined_at, created_at), id
  `).all(end, start).map((row) => ({
    ...row,
    id: Number(row.id),
    active_days: activeDaysInPeriod(period, row.joined_at, row.left_at),
  })).filter((row) => row.active_days > 0);
}

function sharesForBill(db, billId) {
  return db.prepare('SELECT user_id, percent, custom_cents FROM bill_shares WHERE bill_id = ? ORDER BY user_id').all(Number(billId))
    .map((row) => ({ user_id: Number(row.user_id), percent: row.percent === null ? null : Number(row.percent), custom_cents: row.custom_cents === null ? null : Number(row.custom_cents) }));
}

function publicBill(db, row) {
  const shares = sharesForBill(db, row.id);
  return {
    id: Number(row.id),
    name: row.name,
    amount_cents: Number(row.amount_cents),
    cadence: row.cadence,
    due_day: Number(row.due_day),
    starts_on: row.starts_on,
    ends_on: row.ends_on || null,
    payer_user_id: Number(row.payer_user_id),
    split_rule: row.split_rule,
    active: Number(row.active) === 1,
    shares,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function weightsForBill(bill, period, members, shares) {
  const { days } = periodBounds(period);
  const byUser = new Map(shares.map((s) => [s.user_id, s]));
  return members.map((member) => {
    const fraction = Number(member.active_days) / days;
    if (bill.split_rule === 'present_this_month') return 1;
    if (bill.split_rule === 'equal') return member.active_days;
    if (bill.split_rule === 'percentage') {
      const share = byUser.get(member.id);
      const percent = share?.percent ?? 0;
      return percent * fraction;
    }
    if (bill.split_rule === 'custom') return (byUser.get(member.id)?.custom_cents ?? 0) * fraction;
    return 0;
  });
}

function ensureCharges(db, period) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const bills = db.prepare('SELECT * FROM bills WHERE active = 1 ORDER BY id').all();
    const insert = db.prepare(`
      INSERT OR IGNORE INTO bill_charges (bill_id, due_date, period, user_id, amount_cents)
      VALUES (?, ?, ?, ?, ?)
    `);
    for (const bill of bills) {
      const shares = sharesForBill(db, bill.id);
      for (const dueDate of billOccurrences(bill, period)) {
        const already = db.prepare('SELECT COUNT(*) AS n FROM bill_charges WHERE bill_id = ? AND due_date = ?').get(Number(bill.id), dueDate);
        if (Number(already.n) > 0) continue;
        const members = membersForPeriod(db, period);
        if (!members.length) continue;
        const weights = weightsForBill(bill, period, members, shares);
        const allocated = allocateCents(Number(bill.amount_cents), weights);
        for (let i = 0; i < members.length; i++) {
          if (allocated[i] > 0) insert.run(Number(bill.id), dueDate, period, members[i].id, allocated[i]);
        }
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw error;
  }
}

export function statementForPeriod(db, period) {
  ensureCharges(db, period);
  const chargeRows = db.prepare(`
    SELECT c.id, c.bill_id, c.due_date, c.period, c.user_id, c.amount_cents,
           b.name AS bill_name, b.payer_user_id, b.split_rule
    FROM bill_charges c JOIN bills b ON b.id = c.bill_id
    WHERE c.period = ? ORDER BY c.due_date, c.bill_id, c.user_id
  `).all(period);

  const memberMap = new Map();
  const remember = (row) => {
    const id = Number(row.id);
    if (!memberMap.has(id)) {
      memberMap.set(id, {
        user_id: id,
        display_name: row.display_name,
        role: row.role,
        avatar_color: row.avatar_color,
        joined_at: row.joined_at,
        left_at: row.left_at ?? null,
        active_days: activeDaysInPeriod(period, row.joined_at, row.left_at),
        net_cents: 0,
        lines: [],
      });
    }
    return memberMap.get(id);
  };
  for (const row of membersForPeriod(db, period)) remember(row);

  const occurrenceTotals = new Map();
  for (const charge of chargeRows) {
    const user = memberById(db, charge.user_id);
    if (!user) continue;
    const member = remember(user);
    const cents = -Number(charge.amount_cents);
    member.lines.push({
      type: 'charge',
      amount_cents: cents,
      bill_id: Number(charge.bill_id),
      bill_name: charge.bill_name,
      due_date: charge.due_date,
      share_of_total: Number(charge.amount_cents),
    });
    member.net_cents += cents;
    const key = `${charge.bill_id}:${charge.due_date}`;
    occurrenceTotals.set(key, {
      bill_id: Number(charge.bill_id),
      bill_name: charge.bill_name,
      due_date: charge.due_date,
      payer_user_id: Number(charge.payer_user_id),
      total_cents: (occurrenceTotals.get(key)?.total_cents || 0) + Number(charge.amount_cents),
    });
  }
  for (const occurrence of occurrenceTotals.values()) {
    const payer = memberById(db, occurrence.payer_user_id);
    if (!payer) continue;
    const member = remember(payer);
    member.lines.push({
      type: 'paid',
      amount_cents: occurrence.total_cents,
      bill_id: occurrence.bill_id,
      bill_name: occurrence.bill_name,
      due_date: occurrence.due_date,
    });
    member.net_cents += occurrence.total_cents;
  }

  const settlements = db.prepare(`
    SELECT s.id, s.from_user_id, s.to_user_id, s.amount_cents, s.period, s.note, s.recorded_by, s.created_at
    FROM settlements s WHERE s.period = ? ORDER BY s.created_at, s.id
  `).all(period);
  for (const settlement of settlements) {
    const from = memberById(db, settlement.from_user_id);
    const to = memberById(db, settlement.to_user_id);
    if (from) {
      const member = remember(from);
      member.lines.push({
        type: 'settlement_paid',
        amount_cents: Number(settlement.amount_cents),
        settlement_id: Number(settlement.id),
        to_user_id: Number(settlement.to_user_id),
        note: settlement.note,
        created_at: settlement.created_at,
      });
      member.net_cents += Number(settlement.amount_cents);
    }
    if (to) {
      const member = remember(to);
      member.lines.push({
        type: 'settlement_received',
        amount_cents: -Number(settlement.amount_cents),
        settlement_id: Number(settlement.id),
        from_user_id: Number(settlement.from_user_id),
        note: settlement.note,
        created_at: settlement.created_at,
      });
      member.net_cents -= Number(settlement.amount_cents);
    }
  }

  const members = [...memberMap.values()].sort((a, b) => a.display_name.localeCompare(b.display_name) || a.user_id - b.user_id);
  for (const member of members) {
    member.lines.sort((a, b) => String(a.due_date || a.created_at || '').localeCompare(String(b.due_date || b.created_at || '')));
  }
  return {
    period,
    members,
    settlements: settlements.map((s) => ({
      id: Number(s.id),
      from_user_id: Number(s.from_user_id),
      to_user_id: Number(s.to_user_id),
      amount_cents: Number(s.amount_cents),
      period: s.period,
      note: s.note || null,
      recorded_by: Number(s.recorded_by),
      created_at: s.created_at,
    })),
  };
}

export function registerMoneyRoutes(router) {
  router.get('/api/v1/money/bills', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'money');
    const rows = ctx.db.prepare('SELECT * FROM bills ORDER BY active DESC, name COLLATE NOCASE').all();
    return { data: rows.map((row) => publicBill(ctx.db, row)) };
  });

  router.post('/api/v1/money/bills', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'money');
    const name = requireString(ctx.body.name, 'name', { min: 1, max: 120 });
    const amountCents = normalizeAmountCents(ctx.body);
    const cadence = requireString(ctx.body.cadence, 'cadence', { min: 1, max: 20 });
    if (!CADENCES.has(cadence)) throw new HttpError(400, 'cadence is not supported.', 'invalid_input', { field: 'cadence' });
    const dueDay = parseDueDay(ctx.body.due_day, cadence);
    const startsOn = parseDateOnly(ctx.body.starts_on || todayUtc(), 'starts_on');
    const endsOn = ctx.body.ends_on ? parseDateOnly(ctx.body.ends_on, 'ends_on') : null;
    if (endsOn && endsOn < startsOn) throw new HttpError(400, 'ends_on cannot be before starts_on.', 'invalid_input', { field: 'ends_on' });
    const payer = requireActiveMember(ctx.db, ctx.body.payer_user_id, 'payer_user_id');
    const splitRule = requireString(ctx.body.split_rule || 'equal', 'split_rule', { min: 1, max: 30 });
    if (!SPLIT_RULES.has(splitRule)) throw new HttpError(400, 'split_rule is not supported.', 'invalid_input', { field: 'split_rule' });
    const active = activeMemberRows(ctx.db);
    const shares = normalizeShares(ctx.body.shares, splitRule, amountCents, active);

    const result = ctx.withTx(() => {
      const info = ctx.db.prepare(`
        INSERT INTO bills (name, amount_cents, cadence, due_day, starts_on, ends_on, payer_user_id, split_rule, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(name, amountCents, cadence, dueDay, startsOn, endsOn, Number(payer.id), splitRule, ctx.user.id);
      const billId = Number(info.lastInsertRowid);
      const insertShare = ctx.db.prepare('INSERT INTO bill_shares (bill_id, user_id, percent, custom_cents) VALUES (?, ?, ?, ?)');
      for (const share of shares) insertShare.run(billId, share.user_id, share.percent, share.custom_cents);
      return ctx.db.prepare('SELECT * FROM bills WHERE id = ?').get(billId);
    });
    return { data: publicBill(ctx.db, result) };
  });

  router.patch('/api/v1/money/bills/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'money');
    const id = Number(ctx.params.id);
    const current = ctx.db.prepare('SELECT * FROM bills WHERE id = ?').get(id);
    if (!current) throw new HttpError(404, 'Bill not found.', 'bill_not_found');
    const name = ctx.body.name !== undefined ? requireString(ctx.body.name, 'name', { min: 1, max: 120 }) : current.name;
    const amountCents = ctx.body.amount_cents !== undefined || ctx.body.amount !== undefined ? normalizeAmountCents(ctx.body) : Number(current.amount_cents);
    const cadence = ctx.body.cadence !== undefined ? requireString(ctx.body.cadence, 'cadence', { min: 1, max: 20 }) : current.cadence;
    if (!CADENCES.has(cadence)) throw new HttpError(400, 'cadence is not supported.', 'invalid_input', { field: 'cadence' });
    const dueDay = ctx.body.due_day !== undefined ? parseDueDay(ctx.body.due_day, cadence) : Number(current.due_day);
    const startsOn = ctx.body.starts_on !== undefined ? parseDateOnly(ctx.body.starts_on, 'starts_on') : current.starts_on;
    const endsOn = ctx.body.ends_on !== undefined ? (ctx.body.ends_on ? parseDateOnly(ctx.body.ends_on, 'ends_on') : null) : current.ends_on;
    if (endsOn && endsOn < startsOn) throw new HttpError(400, 'ends_on cannot be before starts_on.', 'invalid_input', { field: 'ends_on' });
    const payerId = ctx.body.payer_user_id !== undefined ? Number(requireActiveMember(ctx.db, ctx.body.payer_user_id, 'payer_user_id').id) : Number(current.payer_user_id);
    const splitRule = ctx.body.split_rule !== undefined ? requireString(ctx.body.split_rule, 'split_rule', { min: 1, max: 30 }) : current.split_rule;
    if (!SPLIT_RULES.has(splitRule)) throw new HttpError(400, 'split_rule is not supported.', 'invalid_input', { field: 'split_rule' });
    const active = activeMemberRows(ctx.db);
    const shares = ctx.body.shares !== undefined || ctx.body.split_rule !== undefined
      ? normalizeShares(ctx.body.shares, splitRule, amountCents, active)
      : sharesForBill(ctx.db, id);
    const activeFlag = ctx.body.active !== undefined ? (ctx.body.active ? 1 : 0) : Number(current.active);

    const result = ctx.withTx(() => {
      ctx.db.prepare(`
        UPDATE bills SET name = ?, amount_cents = ?, cadence = ?, due_day = ?, starts_on = ?, ends_on = ?,
          payer_user_id = ?, split_rule = ?, active = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE id = ?
      `).run(name, amountCents, cadence, dueDay, startsOn, endsOn, payerId, splitRule, activeFlag, id);
      ctx.db.prepare('DELETE FROM bill_shares WHERE bill_id = ?').run(id);
      const insertShare = ctx.db.prepare('INSERT INTO bill_shares (bill_id, user_id, percent, custom_cents) VALUES (?, ?, ?, ?)');
      for (const share of shares) insertShare.run(id, share.user_id, share.percent, share.custom_cents);
      return ctx.db.prepare('SELECT * FROM bills WHERE id = ?').get(id);
    });
    return { data: publicBill(ctx.db, result) };
  });

  router.delete('/api/v1/money/bills/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'money');
    const id = Number(ctx.params.id);
    const current = ctx.db.prepare('SELECT * FROM bills WHERE id = ?').get(id);
    if (!current) throw new HttpError(404, 'Bill not found.', 'bill_not_found');
    // History stays: archiving stops future charges and keeps every past charge.
    ctx.db.prepare("UPDATE bills SET active = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?").run(id);
    return { data: { ok: true, archived: true } };
  });

  router.get('/api/v1/money/statement/:period', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'money');
    const period = parsePeriod(ctx.params.period);
    return { data: statementForPeriod(ctx.db, period) };
  });

  router.get('/api/v1/money/statement', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'money');
    const period = ctx.query.period ? parsePeriod(ctx.query.period) : ctx.today.slice(0, 7);
    return { data: statementForPeriod(ctx.db, period) };
  });

  router.get('/api/v1/money/settlements', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'money');
    const period = ctx.query.period ? parsePeriod(ctx.query.period) : null;
    const rows = period
      ? ctx.db.prepare('SELECT * FROM settlements WHERE period = ? ORDER BY created_at DESC, id DESC').all(period)
      : ctx.db.prepare('SELECT * FROM settlements ORDER BY created_at DESC, id DESC').all();
    return {
      data: rows.map((s) => ({
        id: Number(s.id), from_user_id: Number(s.from_user_id), to_user_id: Number(s.to_user_id),
        amount_cents: Number(s.amount_cents), period: s.period, note: s.note || null,
        recorded_by: Number(s.recorded_by), created_at: s.created_at,
      })),
    };
  });

  router.post('/api/v1/money/settlements', (ctx) => {
    const actor = requireUser(ctx);
    requireModule(ctx, 'money');
    const fromId = requireInt(ctx.body.from_user_id, 'from_user_id', { min: 1 });
    const toId = requireInt(ctx.body.to_user_id, 'to_user_id', { min: 1 });
    if (fromId === toId) throw new HttpError(400, 'Choose two different people for a settlement.', 'invalid_input', { field: 'to_user_id' });
    const amountCents = normalizeAmountCents(ctx.body);
    const period = ctx.body.period ? parsePeriod(ctx.body.period) : ctx.today.slice(0, 7);
    const note = optionalString(ctx.body.note, 'note', { max: 300 });
    const from = memberById(ctx.db, fromId);
    const to = memberById(ctx.db, toId);
    if (!from || !to) throw new HttpError(400, 'Both people must be household members.', 'invalid_member');
    // Settlements are append-only. No update or delete route exists by design.
    const info = ctx.db.prepare(`
      INSERT INTO settlements (from_user_id, to_user_id, amount_cents, period, note, recorded_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(fromId, toId, amountCents, period, note, actor.id);
    const row = ctx.db.prepare('SELECT * FROM settlements WHERE id = ?').get(Number(info.lastInsertRowid));
    return {
      data: {
        id: Number(row.id), from_user_id: Number(row.from_user_id), to_user_id: Number(row.to_user_id),
        amount_cents: Number(row.amount_cents), period: row.period, note: row.note || null,
        recorded_by: Number(row.recorded_by), created_at: row.created_at,
      },
    };
  });
}

function normalizeShares(rawShares, splitRule, amountCents, activeMembers) {
  if (splitRule === 'equal' || splitRule === 'present_this_month') return [];
  if (!Array.isArray(rawShares)) throw new HttpError(400, 'shares must list the split for this bill.', 'invalid_input', { field: 'shares' });
  const activeIds = new Set(activeMembers.map((m) => Number(m.id)));
  const seen = new Set();
  if (splitRule === 'percentage') {
    let sum = 0;
    const out = [];
    for (const raw of rawShares) {
      const userId = requireInt(raw?.user_id, 'shares.user_id', { min: 1 });
      if (!activeIds.has(userId) || seen.has(userId)) throw new HttpError(400, 'Each share must name one active member.', 'invalid_input', { field: 'shares' });
      seen.add(userId);
      const percent = Number(raw?.percent);
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) throw new HttpError(400, 'percent must be between 0 and 100.', 'invalid_input', { field: 'shares' });
      sum += percent;
      out.push({ user_id: userId, percent, custom_cents: null });
    }
    if (Math.abs(sum - 100) > 0.01) throw new HttpError(400, 'Percent shares must add up to 100.', 'invalid_shares');
    return out;
  }
  if (splitRule === 'custom') {
    let sum = 0;
    const out = [];
    for (const raw of rawShares) {
      const userId = requireInt(raw?.user_id, 'shares.user_id', { min: 1 });
      if (!activeIds.has(userId) || seen.has(userId)) throw new HttpError(400, 'Each share must name one active member.', 'invalid_input', { field: 'shares' });
      seen.add(userId);
      const custom = raw?.custom_cents !== undefined
        ? requireInt(raw.custom_cents, 'shares.custom_cents', { min: 0 })
        : (() => {
          const rawAmount = typeof raw?.amount === 'number' ? raw.amount.toFixed(2) : String(raw?.amount ?? '').trim();
          if (!/^\d+(?:\.\d{1,2})?$/.test(rawAmount)) throw new HttpError(400, 'Each custom share needs an amount.', 'invalid_input', { field: 'shares' });
          return Math.round(Number(rawAmount) * 100);
        })();
      sum += custom;
      out.push({ user_id: userId, percent: null, custom_cents: custom });
    }
    if (sum !== amountCents) throw new HttpError(400, 'Custom shares must add up to the bill amount.', 'invalid_shares');
    return out;
  }
  return [];
}
