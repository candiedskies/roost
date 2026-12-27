import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createCloudHttpServer } from '../roost/cloud/gateway.js';
import { billingConfig, verifyStripeSignature } from '../roost/cloud/billing.js';
import { getTenantRow, openControlDb, setTenantStatus } from '../roost/cloud/control.js';
import { closeDb } from '../roost/db.js';
import { Client, assertStatus } from './helpers.js';

const SECRET = 'whsec_test_roost';
const STRIPE_KEY = 'sk_test_roost';
const baseSignup = {
  slug: 'juniper-flat',
  household_name: 'Juniper Flat',
  mode: 'roommates',
  owner_display_name: 'Alex',
  owner_username: 'alex',
  password: 'cloud password 123',
  owner_email: 'alex@example.com',
};

class HostClient extends Client {
  constructor(baseUrl, host) { super(baseUrl); this.host = host; }
  request(method, route, { headers = {}, ...options } = {}) {
    return super.request(method, route, { ...options, headers: { 'X-Forwarded-Host': this.host, ...headers } });
  }
}

function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'roost-billing-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }).end(body);
}

async function startMockStripe(t) {
  const calls = [];
  const subscriptions = new Map();
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url, 'http://stripe.test');
    calls.push({ method: req.method, path: url.pathname, headers: req.headers, body });
    if (req.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
      return json(res, 200, { id: 'cs_test_1', url: 'https://checkout.stripe.test/session' });
    }
    if (req.method === 'POST' && url.pathname === '/v1/billing_portal/sessions') {
      return json(res, 200, { id: 'bps_test_1', url: 'https://billing.stripe.test/portal' });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/v1/subscriptions/')) {
      const sub = subscriptions.get(decodeURIComponent(url.pathname.split('/').pop()));
      return sub ? json(res, 200, sub) : json(res, 404, { error: { message: 'No such subscription' } });
    }
    return json(res, 404, { error: { message: 'Not found' } });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}`, calls, subscriptions };
}

async function startCloud(dataDir, stripeUrl) {
  const server = createCloudHttpServer({
    dataDir, domain: 'roost.test', scheme: 'http', publicPort: null, trustProxy: true,
    billing: {
      config: {
        enabled: true, secretKey: STRIPE_KEY, webhookSecret: SECRET,
        prices: { monthly: 'price_monthly', yearly: 'price_yearly' }, trialDays: 14,
      },
      apiBase: stripeUrl,
    },
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let closed = false;
  return {
    server, baseUrl,
    async close() {
      if (closed) return;
      closed = true;
      await new Promise((resolve) => server.close(resolve));
      server.cloud.close();
    },
  };
}

function signed(payload, secret = SECRET, at = Math.floor(Date.now() / 1000)) {
  const signature = createHmac('sha256', secret).update(`${at}.${payload}`).digest('hex');
  return `t=${at},v1=${signature}`;
}

async function sendWebhook(baseUrl, event, { secret = SECRET, signature } = {}) {
  const payload = JSON.stringify(event);
  const response = await fetch(`${baseUrl}/api/v1/cloud/stripe/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature || signed(payload, secret) },
    body: payload,
  });
  return { status: response.status, data: await response.json().catch(() => null) };
}

function controlRow(dataDir, slug) {
  const db = openControlDb(dataDir);
  try { return getTenantRow(db, slug); } finally { closeDb(db); }
}

test('billing config stays disabled without complete Stripe settings and verifies signatures', () => {
  assert.equal(billingConfig({}).enabled, false);
  assert.equal(billingConfig({ STRIPE_SECRET_KEY: STRIPE_KEY }).enabled, false);
  const config = billingConfig({
    STRIPE_SECRET_KEY: STRIPE_KEY, STRIPE_WEBHOOK_SECRET: SECRET,
    STRIPE_PRICE_MONTHLY: 'price_m', ROOST_CLOUD_TRIAL_DAYS: '7',
  });
  assert.equal(config.enabled, true);
  assert.equal(config.trialDays, 7);
  const payload = '{"id":"evt_1"}';
  const now = 1_800_000_000_000;
  const header = signed(payload, SECRET, Math.floor(now / 1000));
  assert.equal(verifyStripeSignature(payload, header, SECRET, { nowMs: now }), true);
  assert.equal(verifyStripeSignature(`${payload}!`, header, SECRET, { nowMs: now }), false);
  assert.equal(verifyStripeSignature(payload, header, SECRET, { nowMs: now + 400_000 }), false);
  assert.equal(verifyStripeSignature(payload, 't=abc,v1=zz', SECRET, { nowMs: now }), false);
});

test('existing cloud control databases gain the billing columns without losing tenants', (t) => {
  const dir = tempDir(t);
  const raw = new DatabaseSync(path.join(dir, 'cloud.db'));
  raw.exec(`
    CREATE TABLE tenants (
      id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, household_name TEXT NOT NULL,
      mode TEXT NOT NULL, owner_username TEXT NOT NULL, owner_display_name TEXT NOT NULL,
      owner_email TEXT, bootstrap_secret TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending_bootstrap',
      status_reason TEXT, plan TEXT NOT NULL DEFAULT 'beta', bootstrapped_at TEXT, last_seen_at TEXT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    );
    INSERT INTO tenants (id, slug, household_name, mode, owner_username, owner_display_name, bootstrap_secret)
    VALUES ('t1', 'legacy-house', 'Legacy House', 'couple', 'alex', 'Alex', 'secret');
  `);
  raw.close();
  const db = openControlDb(dir);
  try {
    const columns = db.prepare('PRAGMA table_info(tenants)').all().map((column) => column.name);
    for (const name of ['stripe_customer_id', 'stripe_subscription_id', 'subscription_status', 'billing_updated_at']) {
      assert.ok(columns.includes(name), `${name} exists`);
    }
    assert.equal(db.prepare('SELECT household_name FROM tenants WHERE slug = ?').get('legacy-house').household_name, 'Legacy House');
    assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'billing_events'").get());
  } finally {
    db.close();
  }
});

test('Stripe checkout, signed webhooks, suspension, recovery and portal work in isolation', async (t) => {
  const dir = tempDir(t);
  const stripe = await startMockStripe(t);
  const cloud = await startCloud(dir, stripe.url);
  t.after(() => cloud.close());
  const owner = new HostClient(cloud.baseUrl, 'juniper-flat.roost.test');
  const signupResponse = await new Client(cloud.baseUrl).post('/api/v1/cloud/signup', { body: baseSignup, csrf: false });
  const created = assertStatus(signupResponse, 201, 'signup').data;
  assertStatus(await owner.get('/api/v1/auth/session'), 200, 'session');
  const token = new URL(created.bootstrap_url).searchParams.get('bootstrap');
  assertStatus(await owner.post('/api/v1/auth/bootstrap', { body: { token }, csrf: false }), 200, 'bootstrap');

  const resident = new HostClient(cloud.baseUrl, 'juniper-flat.roost.test');
  assertStatus(await resident.get('/api/v1/auth/session'), 200, 'resident session');
  const invite = assertStatus(await owner.post('/api/v1/household/invites', { body: {} }), 200, 'invite').data;
  assertStatus(await resident.post('/api/v1/household/join', { body: {
    token: invite.token, username: 'sam', display_name: 'Sam', password: 'resident password 123',
  } }), 200, 'join');

  const anonymous = new HostClient(cloud.baseUrl, 'juniper-flat.roost.test');
  const anon = await anonymous.get('/api/v1/cloud/billing');
  assertStatus(anon, 401, 'anonymous billing status');

  const status = assertStatus(await owner.get('/api/v1/cloud/billing'), 200, 'owner billing status').data;
  assert.equal(status.enabled, true);
  assert.deepEqual(status.plans, ['monthly', 'yearly']);
  assert.equal(status.subscription_status, null);
  assert.equal(status.can_manage, true);
  const residentStatus = assertStatus(await resident.get('/api/v1/cloud/billing'), 200, 'resident billing status').data;
  assert.equal(residentStatus.can_manage, false);
  const residentCheckout = await resident.post('/api/v1/cloud/billing/checkout', { body: { plan: 'monthly' } });
  assertStatus(residentCheckout, 403, 'resident checkout');
  assert.equal(residentCheckout.data.code, 'admin_required');

  const checkout = assertStatus(await owner.post('/api/v1/cloud/billing/checkout', { body: { plan: 'monthly' } }), 200, 'checkout').data;
  assert.equal(checkout.url, 'https://checkout.stripe.test/session');
  const checkoutCall = stripe.calls.filter((call) => call.path === '/v1/checkout/sessions').pop();
  assert.equal(checkoutCall.headers.authorization, `Bearer ${STRIPE_KEY}`);
  assert.match(checkoutCall.headers['content-type'], /application\/x-www-form-urlencoded/);
  const checkoutBody = decodeURIComponent(checkoutCall.body);
  assert.match(checkoutBody, /line_items\[0\]\[price\]=price_monthly/);
  assert.match(checkoutBody, /mode=subscription/);
  assert.match(checkoutBody, /trial_period_days\]=14/);
  assert.match(checkoutBody, /success_url=http:\/\/juniper-flat\.roost\.test\/settings\?billing=success/);
  const badPlan = await owner.post('/api/v1/cloud/billing/checkout', { body: { plan: 'lifetime' } });
  assertStatus(badPlan, 400, 'bad plan');
  assert.equal(badPlan.data.code, 'invalid_plan');

  const row = controlRow(dir, 'juniper-flat');
  const periodEnd = Math.floor(Date.now() / 1000) + 30 * 86400;
  const subscription = {
    id: 'sub_test_1', customer: 'cus_test_1', status: 'active', current_period_end: periodEnd,
    cancel_at_period_end: false, metadata: { tenant_id: row.id, slug: 'juniper-flat' },
    items: { data: [{ price: { id: 'price_monthly' }, current_period_end: periodEnd }] },
  };
  stripe.subscriptions.set(subscription.id, subscription);
  const completed = {
    id: 'evt_completed_1', type: 'checkout.session.completed', created: Math.floor(Date.now() / 1000),
    data: { object: { id: 'cs_test_1', customer: 'cus_test_1', subscription: 'sub_test_1', metadata: { tenant_id: row.id } } },
  };
  const badSignature = await sendWebhook(cloud.baseUrl, completed, { signature: 't=1,v1=bad' });
  assertStatus(badSignature, 400, 'bad stripe signature');
  assert.equal(badSignature.data.code, 'invalid_signature');
  const webhook = await sendWebhook(cloud.baseUrl, completed);
  assertStatus(webhook, 200, 'valid webhook');
  assert.equal(webhook.data.duplicate, false);
  const after = controlRow(dir, 'juniper-flat');
  assert.equal(after.status, 'active');
  assert.equal(after.plan, 'monthly');
  assert.equal(after.subscription_status, 'active');
  assert.equal(after.stripe_customer_id, 'cus_test_1');
  assert.equal(after.stripe_subscription_id, 'sub_test_1');
  assert.equal(after.current_period_end, new Date(periodEnd * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'));
  const subscriptionsFetched = stripe.calls.filter((call) => call.method === 'GET' && call.path === '/v1/subscriptions/sub_test_1').length;
  assert.equal(subscriptionsFetched, 1);
  const duplicateWebhook = await sendWebhook(cloud.baseUrl, completed);
  assertStatus(duplicateWebhook, 200, 'duplicate webhook');
  assert.equal(duplicateWebhook.data.duplicate, true);
  assert.equal(stripe.calls.filter((call) => call.method === 'GET' && call.path === '/v1/subscriptions/sub_test_1').length, subscriptionsFetched, 'duplicate webhook did not call Stripe again');
  const activeStatus = assertStatus(await owner.get('/api/v1/cloud/billing'), 200, 'active status').data;
  assert.equal(activeStatus.plan, 'monthly');
  assert.equal(activeStatus.subscription_status, 'active');
  assert.equal(activeStatus.has_customer, true);
  const already = await owner.post('/api/v1/cloud/billing/checkout', { body: { plan: 'yearly' } });
  assertStatus(already, 409, 'cannot double subscribe');
  assert.equal(already.data.code, 'already_subscribed');

  const portal = assertStatus(await owner.post('/api/v1/cloud/billing/portal', { body: {} }), 200, 'billing portal').data;
  assert.equal(portal.url, 'https://billing.stripe.test/portal');
  const portalCall = stripe.calls.filter((call) => call.path === '/v1/billing_portal/sessions').pop();
  const portalBody = decodeURIComponent(portalCall.body);
  assert.match(portalBody, /customer=cus_test_1/);
  assert.match(portalBody, /return_url=http:\/\/juniper-flat\.roost\.test\/settings/);

  const failed = await sendWebhook(cloud.baseUrl, {
    id: 'evt_failed_1', type: 'invoice.payment_failed', created: Math.floor(Date.now() / 1000),
    data: { object: { id: 'in_test_1', customer: 'cus_test_1', subscription: 'sub_test_1' } },
  });
  assertStatus(failed, 200, 'payment failed webhook');
  const suspended = controlRow(dir, 'juniper-flat');
  assert.equal(suspended.status, 'suspended');
  assert.equal(suspended.status_reason, 'Billing: payment failed');
  assert.equal(suspended.subscription_status, 'past_due');
  const blockedNote = await owner.post('/api/v1/notes', { body: { title: 'Blocked' } });
  assertStatus(blockedNote, 402, 'suspended household writes');
  assert.equal(blockedNote.data.code, 'subscription_suspended');
  assertStatus(await owner.get('/api/v1/notes'), 200, 'reads still work while suspended');
  const portalWhileSuspended = await owner.post('/api/v1/cloud/billing/portal', { body: {} });
  assertStatus(portalWhileSuspended, 200, 'billing portal works while suspended');

  subscription.status = 'active';
  const recovered = await sendWebhook(cloud.baseUrl, {
    id: 'evt_recovered_1', type: 'customer.subscription.updated', created: Math.floor(Date.now() / 1000), data: { object: subscription },
  });
  assertStatus(recovered, 200, 'recovery webhook');
  const restored = controlRow(dir, 'juniper-flat');
  assert.equal(restored.status, 'active');
  assert.equal(restored.status_reason, null);
  assert.equal(restored.subscription_status, 'active');
  assertStatus(await owner.post('/api/v1/notes', { body: { title: 'Back' } }), 200, 'writes resume');

  setTenantStatus({ dataDir: dir, slug: 'juniper-flat', status: 'suspended', reason: 'Pilot pause', actor: 'test' });
  const manualEvent = await sendWebhook(cloud.baseUrl, {
    id: 'evt_manual_1', type: 'customer.subscription.updated', created: Math.floor(Date.now() / 1000), data: { object: subscription },
  });
  assertStatus(manualEvent, 200, 'manual suspension should not be overridden');
  const manual = controlRow(dir, 'juniper-flat');
  assert.equal(manual.status, 'suspended');
  assert.equal(manual.status_reason, 'Pilot pause');

  setTenantStatus({ dataDir: dir, slug: 'juniper-flat', status: 'active', actor: 'test' });
  const cancelled = await sendWebhook(cloud.baseUrl, {
    id: 'evt_cancelled_1', type: 'customer.subscription.deleted', created: Math.floor(Date.now() / 1000),
    data: { object: { ...subscription, status: 'canceled' } },
  });
  assertStatus(cancelled, 200, 'cancelled webhook');
  const ended = controlRow(dir, 'juniper-flat');
  assert.equal(ended.status, 'suspended');
  assert.equal(ended.status_reason, 'Billing: subscription canceled');
  assert.equal(ended.plan, 'cancelled');
  assert.equal(ended.subscription_status, 'canceled');

  const stale = await sendWebhook(cloud.baseUrl, {
    id: 'evt_stale_1', type: 'customer.subscription.updated',
    created: Math.floor(Date.now() / 1000) - 31 * 24 * 60 * 60,
    data: { object: { ...subscription, status: 'active' } },
  });
  assertStatus(stale, 200, 'old event acknowledged');
  assert.equal(stale.data.ignored, true);
  assert.equal(controlRow(dir, 'juniper-flat').status, 'suspended');
});
