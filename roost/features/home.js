/** House info, supplies and shopping lists. Supplies are separate from groceries. */
import { HttpError, optionalString, parseDateOnly, requireString } from '../lib/http.js';
import { moduleEnabled, requireAdminSurfaces, requireModule, requireUser } from './helpers.js';

const SHOPPING_CATEGORIES = new Set(['groceries', 'supplies', 'other']);

function publicSupply(db, row) {
  const open = db.prepare(`
    SELECT id FROM shopping_items
    WHERE checked = 0 AND category = 'supplies' AND lower(name) = lower(?) LIMIT 1
  `).get(row.name);
  return {
    id: Number(row.id),
    name: row.name,
    quantity: row.quantity || null,
    par_level: row.par_level || null,
    notes: row.notes || null,
    last_ordered_at: row.last_ordered_at || null,
    on_shopping_list: Boolean(open),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function publicShoppingItem(row) {
  return {
    id: Number(row.id),
    name: row.name,
    quantity: row.quantity || null,
    category: row.category,
    checked: Number(row.checked) === 1,
    created_by: Number(row.created_by),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function cleanCategory(value) {
  const category = requireString(value || 'groceries', 'category', { min: 1, max: 20 });
  if (!SHOPPING_CATEGORIES.has(category)) {
    throw new HttpError(400, 'category must be groceries, supplies or other.', 'invalid_input', { field: 'category' });
  }
  return category;
}

export function registerHomeRoutes(router) {
  router.get('/api/v1/house-info', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'house');
    const row = ctx.db.prepare('SELECT * FROM house_info WHERE id = 1').get();
    return {
      data: {
        wifi_name: row?.wifi_name || null,
        wifi_password: row?.wifi_password || null,
        landlord_name: row?.landlord_name || null,
        landlord_contact: row?.landlord_contact || null,
        lease_end: row?.lease_end || null,
        bin_day: row?.bin_day || null,
        rules: row?.rules || null,
        updated_at: row?.updated_at || null,
      },
    };
  });

  router.put('/api/v1/house-info', (ctx) => {
    requireAdminSurfaces(ctx);
    requireModule(ctx, 'house');
    const fields = {
      wifi_name: optionalString(ctx.body.wifi_name, 'wifi_name', { max: 120 }),
      wifi_password: optionalString(ctx.body.wifi_password, 'wifi_password', { max: 200 }),
      landlord_name: optionalString(ctx.body.landlord_name, 'landlord_name', { max: 160 }),
      landlord_contact: optionalString(ctx.body.landlord_contact, 'landlord_contact', { max: 240 }),
      lease_end: ctx.body.lease_end ? parseDateOnly(ctx.body.lease_end, 'lease_end') : null,
      bin_day: optionalString(ctx.body.bin_day, 'bin_day', { max: 120 }),
      rules: optionalString(ctx.body.rules, 'rules', { max: 5000 }),
    };
    ctx.db.prepare(`
      UPDATE house_info SET wifi_name = ?, wifi_password = ?, landlord_name = ?, landlord_contact = ?,
        lease_end = ?, bin_day = ?, rules = ?, updated_by = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
      WHERE id = 1
    `).run(fields.wifi_name, fields.wifi_password, fields.landlord_name, fields.landlord_contact,
      fields.lease_end, fields.bin_day, fields.rules, ctx.user.id);
    return { data: { ok: true, ...fields } };
  });

  router.get('/api/v1/supplies', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'supplies');
    const rows = ctx.db.prepare('SELECT * FROM supplies ORDER BY name COLLATE NOCASE, id').all();
    return { data: rows.map((row) => publicSupply(ctx.db, row)) };
  });

  router.post('/api/v1/supplies', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'supplies');
    const name = requireString(ctx.body.name, 'name', { min: 1, max: 160 });
    const quantity = optionalString(ctx.body.quantity, 'quantity', { max: 80 });
    const parLevel = optionalString(ctx.body.par_level, 'par_level', { max: 80 });
    const notes = optionalString(ctx.body.notes, 'notes', { max: 500 });
    if (ctx.db.prepare('SELECT id FROM supplies WHERE lower(name) = lower(?)').get(name)) {
      throw new HttpError(409, 'That supply is already on the list.', 'supply_exists');
    }
    const info = ctx.db.prepare(`
      INSERT INTO supplies (name, quantity, par_level, notes, created_by) VALUES (?, ?, ?, ?, ?)
    `).run(name, quantity, parLevel, notes, ctx.user.id);
    return { data: publicSupply(ctx.db, ctx.db.prepare('SELECT * FROM supplies WHERE id = ?').get(Number(info.lastInsertRowid))) };
  });

  router.patch('/api/v1/supplies/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'supplies');
    const current = ctx.db.prepare('SELECT * FROM supplies WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Supply not found.', 'supply_not_found');
    const name = ctx.body.name !== undefined ? requireString(ctx.body.name, 'name', { min: 1, max: 160 }) : current.name;
    const duplicate = ctx.db.prepare('SELECT id FROM supplies WHERE lower(name) = lower(?) AND id <> ?').get(name, Number(current.id));
    if (duplicate) throw new HttpError(409, 'That supply is already on the list.', 'supply_exists');
    const quantity = ctx.body.quantity !== undefined ? optionalString(ctx.body.quantity, 'quantity', { max: 80 }) : current.quantity;
    const parLevel = ctx.body.par_level !== undefined ? optionalString(ctx.body.par_level, 'par_level', { max: 80 }) : current.par_level;
    const notes = ctx.body.notes !== undefined ? optionalString(ctx.body.notes, 'notes', { max: 500 }) : current.notes;
    ctx.db.prepare(`
      UPDATE supplies SET name = ?, quantity = ?, par_level = ?, notes = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
    `).run(name, quantity, parLevel, notes, Number(current.id));
    return { data: publicSupply(ctx.db, ctx.db.prepare('SELECT * FROM supplies WHERE id = ?').get(Number(current.id))) };
  });

  router.delete('/api/v1/supplies/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'supplies');
    const current = ctx.db.prepare('SELECT id FROM supplies WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Supply not found.', 'supply_not_found');
    ctx.db.prepare('DELETE FROM supplies WHERE id = ?').run(Number(current.id));
    return { data: { ok: true } };
  });

  router.post('/api/v1/supplies/:id/to-shopping', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'supplies');
    requireModule(ctx, 'shopping');
    const supply = ctx.db.prepare('SELECT * FROM supplies WHERE id = ?').get(Number(ctx.params.id));
    if (!supply) throw new HttpError(404, 'Supply not found.', 'supply_not_found');
    const existing = ctx.db.prepare(`
      SELECT * FROM shopping_items
      WHERE checked = 0 AND category = 'supplies' AND lower(name) = lower(?) LIMIT 1
    `).get(supply.name);
    let item = existing;
    let alreadyOnList = Boolean(existing);
    if (!item) {
      const info = ctx.db.prepare(`
        INSERT INTO shopping_items (name, quantity, category, created_by) VALUES (?, ?, 'supplies', ?)
      `).run(supply.name, supply.quantity || supply.par_level || null, ctx.user.id);
      item = ctx.db.prepare('SELECT * FROM shopping_items WHERE id = ?').get(Number(info.lastInsertRowid));
      alreadyOnList = false;
    }
    ctx.db.prepare(`
      UPDATE supplies SET last_ordered_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
      WHERE id = ?
    `).run(Number(supply.id));
    return { data: { item: publicShoppingItem(item), already_on_list: alreadyOnList } };
  });

  router.get('/api/v1/shopping', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'shopping');
    const includeChecked = ctx.query.include_checked === '1';
    const rows = ctx.db.prepare(`
      SELECT * FROM shopping_items ${includeChecked ? '' : 'WHERE checked = 0'}
      ORDER BY checked, category, name COLLATE NOCASE, id
    `).all();
    return { data: rows.map(publicShoppingItem) };
  });

  router.post('/api/v1/shopping', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'shopping');
    const name = requireString(ctx.body.name, 'name', { min: 1, max: 160 });
    const quantity = optionalString(ctx.body.quantity, 'quantity', { max: 80 });
    const category = cleanCategory(ctx.body.category || 'groceries');
    const info = ctx.db.prepare(`
      INSERT INTO shopping_items (name, quantity, category, created_by) VALUES (?, ?, ?, ?)
    `).run(name, quantity, category, ctx.user.id);
    return { data: publicShoppingItem(ctx.db.prepare('SELECT * FROM shopping_items WHERE id = ?').get(Number(info.lastInsertRowid))) };
  });

  router.patch('/api/v1/shopping/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'shopping');
    const current = ctx.db.prepare('SELECT * FROM shopping_items WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Shopping item not found.', 'shopping_not_found');
    const name = ctx.body.name !== undefined ? requireString(ctx.body.name, 'name', { min: 1, max: 160 }) : current.name;
    const quantity = ctx.body.quantity !== undefined ? optionalString(ctx.body.quantity, 'quantity', { max: 80 }) : current.quantity;
    const category = ctx.body.category !== undefined ? cleanCategory(ctx.body.category) : current.category;
    const checked = ctx.body.checked !== undefined ? (ctx.body.checked ? 1 : 0) : Number(current.checked);
    ctx.db.prepare(`
      UPDATE shopping_items SET name = ?, quantity = ?, category = ?, checked = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
    `).run(name, quantity, category, checked, Number(current.id));
    return { data: publicShoppingItem(ctx.db.prepare('SELECT * FROM shopping_items WHERE id = ?').get(Number(current.id))) };
  });

  router.delete('/api/v1/shopping/:id', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'shopping');
    const current = ctx.db.prepare('SELECT id FROM shopping_items WHERE id = ?').get(Number(ctx.params.id));
    if (!current) throw new HttpError(404, 'Shopping item not found.', 'shopping_not_found');
    ctx.db.prepare('DELETE FROM shopping_items WHERE id = ?').run(Number(current.id));
    return { data: { ok: true } };
  });

  router.post('/api/v1/shopping/clear-checked', (ctx) => {
    requireUser(ctx);
    requireModule(ctx, 'shopping');
    const info = ctx.db.prepare('DELETE FROM shopping_items WHERE checked = 1').run();
    return { data: { ok: true, removed: Number(info.changes) } };
  });
}

export function suppliesModuleAvailable(db) {
  return moduleEnabled(db, 'supplies');
}
