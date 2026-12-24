/** Calendar and household-day helpers. All API dates are UTC. */

export function nowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function todayUtc(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

export function formatYmd(date) {
  return date.toISOString().slice(0, 10);
}

export function parseYmd(value) {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid date: ${value}`);
  return date;
}

export function addDays(value, days) {
  const date = typeof value === 'string' ? parseYmd(value) : new Date(value.getTime());
  date.setUTCDate(date.getUTCDate() + days);
  return formatYmd(date);
}

export function daysInMonth(period) {
  const [year, month] = period.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function periodBounds(period) {
  const [year, month] = period.split('-').map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { start: `${period}-01`, end: `${period}-${String(last).padStart(2, '0')}`, days: last };
}

export function periodOf(yyyyMmDd) {
  return String(yyyyMmDd).slice(0, 7);
}

export function shiftPeriod(period, months) {
  const [year, month] = period.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + months, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function dateKeyOf(iso) {
  return String(iso || '').slice(0, 10);
}

/** Monday-based week start (YYYY-MM-DD). */
export function weekStart(dateText) {
  const date = parseYmd(dateText);
  const day = date.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  return addDays(dateText, diff);
}

/**
 * How many days of the period a member was part of the household.
 * `joinedAt` and `leftAt` are ISO timestamps; null joinedAt counts from the start.
 */
export function activeDaysInPeriod(period, joinedAt, leftAt) {
  const { start, end, days } = periodBounds(period);
  const joined = joinedAt ? dateKeyOf(joinedAt) : start;
  const left = leftAt ? dateKeyOf(leftAt) : end;
  const from = joined > start ? joined : start;
  const to = left < end ? left : end;
  if (from > to) return 0;
  const fromMs = parseYmd(from).getTime();
  const toMs = parseYmd(to).getTime();
  return Math.max(0, Math.min(days, Math.round((toMs - fromMs) / 86400000) + 1));
}

/** Next yearly occurrence on or after `today`. */
export function nextYearlyOccurrence(eventDate, today) {
  const [, month, day] = eventDate.split('-').map(Number);
  const todayYear = Number(today.slice(0, 4));
  const make = (year) => {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
  };
  let candidate = make(todayYear);
  if (candidate < today) candidate = make(todayYear + 1);
  return candidate;
}

export function daysUntil(fromDate, toDate) {
  return Math.round((parseYmd(toDate).getTime() - parseYmd(fromDate).getTime()) / 86400000);
}

export function monthsAgoPeriod(today, count) {
  return shiftPeriod(periodOf(today), -count);
}

export function quarterStartPeriod(today) {
  const [year, month] = today.slice(0, 7).split('-').map(Number);
  const firstMonth = Math.floor((month - 1) / 3) * 3 + 1;
  return `${year}-${String(firstMonth).padStart(2, '0')}`;
}
