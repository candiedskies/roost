#!/usr/bin/env node
/** Seed a realistic demo household. Never run against a household with users. */
import { openDb, closeDb, defaultDbPath } from '../roost/db.js';
import { hashPassword } from '../roost/lib/password.js';
import { defaultsForMode, isHouseholdMode, modeRules } from '../roost/mode.js';
import { todayUtc, periodOf, addDays } from '../roost/lib/dates.js';

const args = process.argv.slice(2);
const read = (flag, fallback = null) => {
  const at = args.indexOf(flag);
  return at >= 0 ? args[at + 1] : fallback;
};
const mode = read('--mode', 'roommates');
if (!isHouseholdMode(mode)) {
  console.error('--mode must be roommates or couple');
  process.exit(1);
}
const dbPath = read('--db', defaultDbPath());
const db = openDb(dbPath);
const today = todayUtc();
const monthStart = `${periodOf(today)}-01`;
const passwordHash = await hashPassword('roostdemo');
const names = mode === 'couple'
  ? [['alex', 'Alex'], ['jamie', 'Jamie']]
  : [['alex', 'Alex'], ['sam', 'Sam'], ['priya', 'Priya'], ['noah', 'Noah']];

// Check after taking the write lock: setup or another seed could finish during hashing.
db.exec('BEGIN IMMEDIATE');
try {
  if (db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
    throw new Error('This database already has users. Use a fresh ROOST_DB_PATH for the demo.');
  }
  const rules = modeRules(mode);
  db.prepare(`
    UPDATE households SET name = ?, mode = ?, weekly_checkin_enabled = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = 1
  `).run(mode === 'couple' ? 'Juniper Flat' : 'Alder Street 12', mode, rules.checkinsDefault ? 1 : 0);
  db.prepare('DELETE FROM household_modules').run();
  const insertModule = db.prepare('INSERT INTO household_modules (module_key, enabled) VALUES (?, ?)');
  for (const item of defaultsForMode(mode)) insertModule.run(item.key, item.enabled ? 1 : 0);
  const insertUser = db.prepare(`
    INSERT INTO users (username, display_name, password_hash, role, avatar_color, joined_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const colors = ['#8B7355', '#A65D57', '#5D7A8A', '#6B7A5D'];
  const ids = {};
  for (let i = 0; i < names.length; i++) {
    const [username, displayName] = names[i];
    const role = i === 0 ? 'admin' : rules.permissions.joinerRole;
    const info = insertUser.run(username, displayName, passwordHash, role, colors[i], `${monthStart}T09:00:00Z`);
    ids[username] = Number(info.lastInsertRowid);
  }

  if (mode === 'roommates') {
    const insertBill = db.prepare(`
      INSERT INTO bills (name, amount_cents, cadence, due_day, starts_on, payer_user_id, split_rule, created_by)
      VALUES (?, ?, ?, ?, ?, ?, 'equal', ?)
    `);
    insertBill.run('Rent', 240000, 'monthly', 1, monthStart, ids.alex, ids.alex);
    insertBill.run('Electricity', 7800, 'monthly', 12, monthStart, ids.sam, ids.alex);
    insertBill.run('Water', 4200, 'monthly', 18, monthStart, ids.priya, ids.alex);
    insertBill.run('Internet', 4500, 'monthly', 22, monthStart, ids.noah, ids.alex);
    insertBill.run('Streaming', 1800, 'monthly', 25, monthStart, ids.alex, ids.alex);
    const insertChore = db.prepare(`
      INSERT INTO chores (title, points, cadence, assigned_user_id, created_by)
      VALUES (?, ?, ?, ?, ?)
    `);
    insertChore.run('Take out the bins', 2, 'weekly', ids.sam, ids.alex);
    insertChore.run('Clean the kitchen', 4, 'weekly', ids.priya, ids.alex);
    insertChore.run('Bathroom', 3, 'weekly', ids.noah, ids.alex);
    insertChore.run('Hoover the stairs', 2, 'weekly', ids.alex, ids.alex);
  } else {
    const insertBill = db.prepare(`
      INSERT INTO bills (name, amount_cents, cadence, due_day, starts_on, payer_user_id, split_rule, created_by)
      VALUES (?, ?, 'monthly', ?, ?, ?, 'equal', ?)
    `);
    insertBill.run('Rent', 165000, 1, monthStart, ids.alex, ids.alex);
    insertBill.run('Internet', 4500, 20, monthStart, ids.jamie, ids.alex);
    const insertChore = db.prepare('INSERT INTO chores (title, points, cadence, assigned_user_id, created_by) VALUES (?, ?, ?, ?, ?)');
    insertChore.run('Bins', 2, 'weekly', ids.alex, ids.alex);
    insertChore.run('Kitchen', 3, 'weekly', ids.jamie, ids.alex);
    const insertDate = db.prepare(`
      INSERT INTO important_dates (title, event_date, recurs_yearly, notes, created_by)
      VALUES (?, ?, 1, ?, ?)
    `);
    insertDate.run('Anniversary', '2022-06-18', 'The day we met at the market', ids.alex);
    insertDate.run("Jamie's birthday", '1994-09-03', null, ids.alex);
    const insertMemory = db.prepare(`
      INSERT INTO memories (title, body, occurred_on, created_by) VALUES (?, ?, ?, ?)
    `);
    const pastYear = Number(today.slice(0, 4)) - (today.endsWith('-02-29') ? 4 : 2);
    insertMemory.run('First weekend away', 'A tiny cabin, too much rain, one very good card game.', `${pastYear}${today.slice(4)}`, ids.alex);
    insertMemory.run('The blue kitchen', 'We painted it twice and kept the second colour.', '2023-06-15', ids.jamie);
    db.prepare(`
      INSERT INTO journal_entries (entry_date, title, body, mood, created_by) VALUES (?, ?, ?, ?, ?)
    `).run(addDays(today, -1), 'Pasta night', 'Jamie made the sauce. I finally got the dough right.', 'great', ids.alex);
    db.prepare(`
      INSERT INTO together_ideas (title, notes, proposed_by) VALUES (?, ?, ?)
    `).run('Coast day trip', 'Take the early train and come back after sunset.', ids.alex);
    db.prepare(`
      INSERT INTO goals (title, target_count, current_count, unit, created_by) VALUES (?, ?, ?, ?, ?)
    `).run('Cook at home together', 12, 3, 'dinners', ids.jamie);
  }

  const logCompletion = db.prepare(`
    INSERT INTO chore_completions (chore_id, completed_by, points, completed_at)
    VALUES (?, ?, ?, ?)
  `);
  const chores = db.prepare('SELECT * FROM chores ORDER BY id').all();
  for (const [index, chore] of chores.entries()) {
    logCompletion.run(chore.id, chore.assigned_user_id, chore.points, `${addDays(today, -index - 1)}T17:30:00Z`);
  }

  const insertSupply = db.prepare('INSERT INTO supplies (name, quantity, par_level, created_by) VALUES (?, ?, ?, ?)');
  insertSupply.run('Toilet paper', '4 rolls', '6 rolls', ids.alex);
  insertSupply.run('Dish soap', '1 bottle', '1 bottle', ids.alex);
  const insertShopping = db.prepare('INSERT INTO shopping_items (name, quantity, category, created_by) VALUES (?, ?, ?, ?)');
  insertShopping.run('Oat milk', '2 cartons', 'groceries', ids.alex);
  insertShopping.run('Sourdough', '1 loaf', 'groceries', ids.alex);
  insertShopping.run('Sponges', '2', 'supplies', ids.sam || ids.jamie);

  const insertNote = db.prepare('INSERT INTO notes (title, body, pinned, created_by) VALUES (?, ?, ?, ?)');
  insertNote.run('Wifi', 'Network: AlderNet\nPassword: ask Alex for the new one', 1, ids.alex);
  insertNote.run('Bin day', 'Bins out Monday night. Recycling every other week.', 0, ids.alex);

  const insertEvent = db.prepare(`
    INSERT INTO calendar_events (title, starts_at, ends_at, all_day, notes, created_by)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertEvent.run('House dinner', `${addDays(today, 3)}T18:30`, `${addDays(today, 3)}T21:00`, 0, 'Everyone cooks one dish.', ids.alex);

  db.prepare(`
    UPDATE house_info SET wifi_name = ?, wifi_password = ?, landlord_name = ?, landlord_contact = ?,
      lease_end = ?, bin_day = ?, rules = ?, updated_by = ?
    WHERE id = 1
  `).run('AlderNet', 'demo-password-change-me', 'Mira Property', 'mira@example.test',
    addDays(today, 240).slice(0, 4) + '-09-30', 'Monday night', 'Quiet after 22:30. Guests tell the house first.', ids.alex);

  db.exec('COMMIT');
  console.log(`Demo household seeded in ${dbPath}`);
  console.log(`Sign in as alex / roostdemo (${mode}).`);
} catch (error) {
  try { db.exec('ROLLBACK'); } catch { /* ignore */ }
  throw error;
} finally {
  closeDb(db);
}
