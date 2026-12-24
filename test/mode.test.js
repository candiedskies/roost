import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startServer, Client, setupHouse, joinMember, assertStatus } from './helpers.js';

test('roommates household: owner runs the house, residents join as members', async () => {
  const server = await startServer();
  try {
    const owner = new Client(server.baseUrl);
    const session = await owner.get('/api/v1/auth/session');
    assert.equal(assertStatus(session, 200).data.setupRequired, true);
    const setup = await setupHouse(owner, { mode: 'roommates', householdName: 'Oak Street' });
    assert.equal(setup.household.mode_id, 'roommates');
    assert.equal(setup.user.role, 'admin');
    assert.equal(setup.household.admin_surfaces, true);
    assert.ok(setup.household.enabled_modules.includes('money'));
    assert.ok(setup.household.enabled_modules.includes('chores'));
    assert.ok(setup.household.enabled_modules.includes('supplies'));
    assert.ok(!setup.household.enabled_modules.includes('journal'));

    const { client: resident, joined } = await joinMember(owner, server.baseUrl, { username: 'roomie', displayName: 'Roomie' });
    assert.equal(joined.user.role, 'member');
    const household = assertStatus(await resident.get('/api/v1/household'), 200).data;
    assert.equal(household.admin_surfaces, false);
    assert.equal(household.members.length, 2);
    assertStatus(await resident.post('/api/v1/household/invites', { body: {} }), 403, 'resident invite');
    assertStatus(await resident.get('/api/v1/relationship/dates'), 403, 'relationship module off');
  } finally {
    await server.close();
  }
});

test('couple household: two equal admins, relationship modules on, no admin-only surfaces', async () => {
  const server = await startServer();
  try {
    const owner = new Client(server.baseUrl);
    const setup = await setupHouse(owner, { mode: 'couple', householdName: 'Our Flat' });
    assert.equal(setup.household.mode_id, 'couple');
    assert.equal(setup.household.mode.permissions.hideAdminSurfaces, true);
    assert.equal(setup.household.weekly_checkin_enabled, false);
    for (const key of ['dates', 'journal', 'memories', 'ideas', 'goals']) {
      assert.ok(setup.household.enabled_modules.includes(key), `${key} is on by default for couples`);
    }
    assert.ok(!setup.household.enabled_modules.includes('checkins'), 'weekly check-in is off by default');

    const { client: partner, joined } = await joinMember(owner, server.baseUrl, { username: 'partner', displayName: 'Partner' });
    assert.equal(joined.user.role, 'admin');
    const household = assertStatus(await partner.get('/api/v1/household'), 200).data;
    assert.equal(household.admin_surfaces, true);
    assert.equal(household.mode.permissions.hideAdminSurfaces, true);
    assert.equal(household.members.every((member) => member.role === 'admin'), true);
    assertStatus(await owner.post('/api/v1/household/invites', { body: {} }), 409, 'couple is full');
    assertStatus(await partner.post('/api/v1/household/invites', { body: {} }), 409, 'partner also sees full');
  } finally {
    await server.close();
  }
});

test('shared feature code does not branch on the mode name', () => {
  const dir = new URL('../roost/features/', import.meta.url);
  const findings = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.js')) continue;
    const text = readFileSync(new URL(name, dir), 'utf8');
    if (/\bmode\s*===?|\bmode\s*!==?/.test(text) && name !== 'auth.js') findings.push(name);
    // auth.js may use modeRules(), not literal comparisons either.
    if (/\bmode\s*===?|\bmode\s*!==?/.test(text)) findings.push(name);
  }
  assert.deepEqual(findings, [], `mode conditionals belong in roost/mode.js: ${findings.join(', ')}`);
});

test('no old product name appears in the shipped Roost runtime or public app', () => {
  const dirs = [new URL('../roost/', import.meta.url), new URL('../roost/public/', import.meta.url)];
  const findings = [];
  for (const root of dirs) {
    const walk = (folder) => {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue;
        const full = `${folder}${entry.name}${entry.isDirectory() ? '/' : ''}`;
        if (entry.isDirectory()) {
          if (['locales', 'fonts', 'icons', 'views'].includes(entry.name)) continue;
          walk(full);
        } else if (/\.(js|css|html|webmanifest)$/.test(entry.name)) {
          const text = readFileSync(fileURLToPath(full), 'utf8');
          if (/Yuvomi/i.test(text)) findings.push(`${root.pathname}${entry.name}`);
        }
      }
    };
    walk(fileURLToPath(root));
  }
  assert.deepEqual(findings, [], `old name still shipped: ${findings.join(', ')}`);
});
