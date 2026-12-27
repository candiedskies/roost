/** Roost Cloud billing: Stripe Checkout, signed webhooks and customer portal. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpError } from '../lib/http.js';
import { getTenantById, tenantUrl } from './control.js';

const ACTIVE_STATUSES = new Set(['active', 'trialing']);
const SUSPEND_STATUSES = new Set(['past_due', 'unpaid', 'paused', 'incomplete_expired', 'canceled']);

export function billingConfig(env = process.env) {
  const secretKey = String(env.STRIPE_SECRET_KEY || '').trim();
  const webhookSecret = String(env.STRIPE_WEBHOOK_SECRET || '').trim();
  const monthly = String(env.STRIPE_PRICE_MONTHLY || '').trim();
  const yearly = String(env.STRIPE_PRICE_YEARLY || '').trim();
  const rawTrial = env.ROOST_CLOUD_TRIAL_DAYS === undefined ? 14 : Number(env.ROOST_CLOUD_TRIAL_DAYS);
  const trialDays = Number.isInteger(rawTrial) && rawTrial >= 0 ? rawTrial : 14;
  return {
    enabled: Boolean(secretKey && webhookSecret && (monthly || yearly)),
    secretKey, webhookSecret,
    prices: { monthly, yearly },
    trialDays,
  };
}

function formEncode(params) {
  const out = [];
  const walk = (key, value) => {
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(`${key}[${index}]`, item));
    } else if (typeof value === 'object') {
      for (const [childKey, child] of Object.entries(value)) walk(`${key}[${childKey}]`, child);
    } else {
      out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }
  };
  for (const [key, value] of Object.entries(params || {})) walk(key, value);
  return out.join('&');
}

function cleanIso(seconds) {
  if (seconds === null || seconds === undefined || seconds === '') return null;
  const ms = Number(seconds) * 1000;
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function stripeId(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value.id === 'string') return value.id;
  return null;
}

export function verifyStripeSignature(payload, header, secret, { nowMs = Date.now(), toleranceSeconds = 300 } = {}) {
  if (!header || !secret) return false;
  const parts = String(header).split(',').map((part) => part.trim()).filter(Boolean);
  let timestamp = null;
  const signatures = [];
  for (const part of parts) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    const key = part.slice(0, at);
    const value = part.slice(at + 1);
    if (key === 't') timestamp = value;
    if (key === 'v1') signatures.push(value);
  }
  if (!timestamp || !/^\d+$/.test(timestamp) || !signatures.length) return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > toleranceSeconds) return false;
  const raw = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
  const expected = createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`), raw]))
    .digest();
  for (const signature of signatures) {
    let supplied;
    try { supplied = Buffer.from(signature, 'hex'); } catch { continue; }
    if (supplied.length === expected.length && timingSafeEqual(expected, supplied)) return true;
  }
  return false;
}

function isBillingSuspension(reason) {
  return typeof reason === 'string' && reason.startsWith('Billing:');
}

function mapPlan(priceId, prices, fallback = 'paid') {
  if (priceId && priceId === prices.monthly) return 'monthly';
  if (priceId && priceId === prices.yearly) return 'yearly';
  return fallback;
}

function recordCloudEvent(controlDb, tenantId, action, detail = null) {
  controlDb.prepare('INSERT INTO cloud_events (tenant_id, action, detail, actor) VALUES (?, ?, ?, ?)')
    .run(String(tenantId), action, detail, 'stripe');
}

function subscriptionFields(sub) {
  const item = Array.isArray(sub.items?.data) ? sub.items.data[0] : null;
  const priceId = item?.price?.id || item?.plan?.id || null;
  const periodEnd = sub.current_period_end ?? item?.current_period_end ?? null;
  return {
    status: String(sub.status || 'unknown'),
    priceId,
    customerId: stripeId(sub.customer),
    periodEnd: cleanIso(periodEnd),
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
  };
}

function applySubscription(controlDb, tenant, sub, config, nowIso) {
  const fields = subscriptionFields(sub);
  const active = ACTIVE_STATUSES.has(fields.status);
  const plan = fields.status === 'canceled' ? 'cancelled' : mapPlan(fields.priceId, config.prices, tenant.plan || 'paid');
  let nextStatus = tenant.status;
  let nextReason = tenant.status_reason || null;
  if (tenant.status === 'pending_bootstrap') {
    // The owner claims the household before billing can be managed in settings.
  } else if (active) {
    if (tenant.status === 'suspended' && isBillingSuspension(nextReason)) {
      nextStatus = 'active';
      nextReason = null;
    }
  } else if (SUSPEND_STATUSES.has(fields.status)) {
    if (tenant.status === 'active' || (tenant.status === 'suspended' && isBillingSuspension(nextReason))) {
      nextStatus = 'suspended';
      nextReason = fields.status === 'past_due' ? 'Billing: payment overdue' : `Billing: subscription ${fields.status}`;
    }
  }
  controlDb.prepare(`
    UPDATE tenants SET stripe_customer_id = ?, stripe_subscription_id = ?, stripe_price_id = ?,
      subscription_status = ?, current_period_end = ?, cancel_at_period_end = ?, plan = ?,
      status = ?, status_reason = ?, billing_updated_at = ?, updated_at = ?
    WHERE id = ?
  `).run(
    fields.customerId || tenant.stripe_customer_id || null,
    sub.id || tenant.stripe_subscription_id || null,
    fields.priceId || tenant.stripe_price_id || null,
    fields.status,
    fields.periodEnd || tenant.current_period_end || null,
    fields.cancelAtPeriodEnd ? 1 : 0,
    plan,
    nextStatus,
    nextStatus === 'suspended' ? nextReason : null,
    nowIso, nowIso, tenant.id,
  );
  recordCloudEvent(controlDb, tenant.id, `billing.subscription_${fields.status}`, JSON.stringify({ plan }));
  return getTenantById(controlDb, tenant.id);
}

function applyPaymentFailure(controlDb, tenant, { subscriptionId, customerId }, nowIso) {
  let nextStatus = tenant.status;
  let nextReason = tenant.status_reason || null;
  if (tenant.status === 'active') {
    nextStatus = 'suspended';
    nextReason = 'Billing: payment failed';
  } else if (tenant.status === 'suspended' && isBillingSuspension(nextReason)) {
    nextReason = 'Billing: payment failed';
  }
  controlDb.prepare(`
    UPDATE tenants SET subscription_status = 'past_due',
      stripe_subscription_id = COALESCE(?, stripe_subscription_id),
      stripe_customer_id = COALESCE(?, stripe_customer_id),
      status = ?, status_reason = ?, billing_updated_at = ?, updated_at = ?
    WHERE id = ?
  `).run(subscriptionId || null, customerId || null, nextStatus, nextStatus === 'suspended' ? nextReason : null, nowIso, nowIso, tenant.id);
  recordCloudEvent(controlDb, tenant.id, 'billing.payment_failed', null);
}

function findTenantByStripe(controlDb, { tenantId = null, subscriptionId = null, customerId = null } = {}) {
  if (tenantId) {
    const row = getTenantById(controlDb, tenantId);
    if (row) return row;
  }
  if (subscriptionId) {
    const row = controlDb.prepare('SELECT * FROM tenants WHERE stripe_subscription_id = ?').get(subscriptionId);
    if (row) return row;
  }
  if (customerId) {
    const row = controlDb.prepare('SELECT * FROM tenants WHERE stripe_customer_id = ?').get(customerId);
    if (row) return row;
  }
  return null;
}

export function createBilling({
  controlDb, config = billingConfig(), domain = 'localhost', scheme = 'https', publicPort = null,
  apiBase = 'https://api.stripe.com', fetchImpl = fetch, now = () => Date.now(),
} = {}) {
  if (!controlDb) throw new Error('createBilling needs a control database.');
  const base = String(apiBase).replace(/\/+$/, '');
  const trialDays = Number.isInteger(config.trialDays) && config.trialDays >= 0 ? config.trialDays : 0;

  async function stripeRequest(method, route, params) {
    if (!config.secretKey) throw new HttpError(503, 'Billing is not configured on this server.', 'billing_disabled');
    const url = new URL(route.startsWith('http') ? route : `${base}${route}`);
    const headers = { Authorization: `Bearer ${config.secretKey}`, Accept: 'application/json' };
    let body;
    if (method === 'GET') {
      if (params) for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    } else {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = formEncode(params);
    }
    const response = await fetchImpl(url, { method, headers, body, redirect: 'error', signal: AbortSignal.timeout(15000) });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!response.ok) {
      console.error('[Roost Cloud] Stripe request failed:', data?.error?.message || response.status);
      throw new HttpError(502, 'The billing provider could not complete that request. Try again shortly.', 'billing_provider_error');
    }
    return data;
  }

  function statusFor(row) {
    const plans = Object.entries(config.prices).filter(([, priceId]) => Boolean(priceId)).map(([plan]) => plan);
    return {
      enabled: Boolean(config.enabled),
      plans,
      plan: row.plan,
      subscription_status: row.subscription_status || null,
      current_period_end: row.current_period_end || null,
      cancel_at_period_end: Boolean(Number(row.cancel_at_period_end)),
      status: row.status,
      status_reason: row.status_reason || null,
      has_customer: Boolean(row.stripe_customer_id),
      trial_days: trialDays,
    };
  }

  async function createCheckout(row, plan) {
    if (!config.enabled) throw new HttpError(503, 'Billing is not configured on this server.', 'billing_disabled');
    const priceId = typeof plan === 'string' ? config.prices[plan] : null;
    if (!priceId) throw new HttpError(400, 'Choose the monthly or yearly plan.', 'invalid_plan', { field: 'plan' });
    if (['active', 'trialing', 'past_due', 'unpaid', 'paused', 'incomplete'].includes(row.subscription_status || '')) {
      throw new HttpError(409, 'This household already has a subscription. Manage it instead.', 'already_subscribed');
    }
    const returnBase = tenantUrl(row.slug, { domain, scheme, publicPort });
    const params = {
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${returnBase}/settings?billing=success`,
      cancel_url: `${returnBase}/settings?billing=cancelled`,
      client_reference_id: row.id,
      metadata: { tenant_id: row.id, slug: row.slug },
      subscription_data: { metadata: { tenant_id: row.id, slug: row.slug } },
    };
    if (row.stripe_customer_id) params.customer = row.stripe_customer_id;
    if (trialDays > 0 && !row.stripe_subscription_id) {
      params.subscription_data.trial_period_days = trialDays;
    }
    const session = await stripeRequest('POST', '/v1/checkout/sessions', params);
    if (!session?.url) throw new HttpError(502, 'The billing provider did not return a checkout page.', 'billing_provider_error');
    return { url: session.url, id: session.id || null };
  }

  async function createPortal(row) {
    if (!config.enabled) throw new HttpError(503, 'Billing is not configured on this server.', 'billing_disabled');
    if (!row.stripe_customer_id) {
      throw new HttpError(409, 'Start a subscription before opening the billing portal.', 'no_customer');
    }
    const returnUrl = `${tenantUrl(row.slug, { domain, scheme, publicPort })}/settings`;
    const session = await stripeRequest('POST', '/v1/billing_portal/sessions', {
      customer: row.stripe_customer_id,
      return_url: returnUrl,
    });
    if (!session?.url) throw new HttpError(502, 'The billing provider did not return a billing portal.', 'billing_provider_error');
    return { url: session.url };
  }

  async function handleWebhook(rawBody, signatureHeader) {
    if (!config.secretKey || !config.webhookSecret) {
      throw new HttpError(404, 'Billing webhooks are not enabled.', 'billing_disabled');
    }
    if (!verifyStripeSignature(rawBody, signatureHeader, config.webhookSecret, { nowMs: now() })) {
      throw new HttpError(400, 'The Stripe signature is invalid.', 'invalid_signature');
    }
    let event;
    try { event = JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody)); } catch {
      throw new HttpError(400, 'The webhook payload is not valid JSON.', 'invalid_event');
    }
    if (!event || typeof event.id !== 'string' || typeof event.type !== 'string') {
      throw new HttpError(400, 'The webhook event is malformed.', 'invalid_event');
    }
    if (controlDb.prepare('SELECT 1 FROM billing_events WHERE event_id = ?').get(event.id)) {
      return { duplicate: true };
    }
    if (event.type === 'checkout.session.completed') {
      const tenantId = event.data?.object?.metadata?.tenant_id || event.data?.object?.client_reference_id || null;
      if (tenantId && !getTenantById(controlDb, tenantId)) return { duplicate: false, ignored: true };
    }

    const today = new Date(now()).getTime();
    const eventAge = Number(event.created);
    if (Number.isFinite(eventAge) && eventAge > 0 && today - eventAge * 1000 > 30 * 86400_000) {
      return { duplicate: true, ignored: true };
    }

    const object = event.data?.object && typeof event.data.object === 'object' ? event.data.object : {};
    const nowIso = new Date(now()).toISOString().replace(/\.\d{3}Z$/, 'Z');
    let tenant = null;
    let action = null;

    if (event.type === 'checkout.session.completed') {
      const tenantId = object.metadata?.tenant_id || object.client_reference_id || null;
      tenant = tenantId ? getTenantById(controlDb, tenantId) : null;
      if (tenant) {
        const customerId = stripeId(object.customer);
        const subscriptionId = stripeId(object.subscription);
        if (subscriptionId) {
          const sub = await stripeRequest('GET', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`);
          action = { kind: 'subscription', sub, customerId };
        } else if (customerId) {
          action = { kind: 'customer', customerId };
        }
      }
    } else if (['customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'].includes(event.type)) {
      const subscriptionId = stripeId(object.id);
      const customerId = stripeId(object.customer);
      tenant = findTenantByStripe(controlDb, { tenantId: object.metadata?.tenant_id || null, subscriptionId, customerId });
      if (tenant) action = { kind: 'subscription', sub: object };
    } else if (event.type === 'invoice.payment_failed') {
      const subscriptionId = stripeId(object.subscription);
      const customerId = stripeId(object.customer);
      tenant = findTenantByStripe(controlDb, { subscriptionId, customerId });
      if (tenant) action = { kind: 'payment_failed', subscriptionId, customerId };
    } else if (event.type === 'invoice.paid') {
      const subscriptionId = stripeId(object.subscription);
      const customerId = stripeId(object.customer);
      tenant = findTenantByStripe(controlDb, { subscriptionId, customerId });
      if (tenant && subscriptionId) {
        const sub = await stripeRequest('GET', `/v1/subscriptions/${encodeURIComponent(subscriptionId)}`);
        action = { kind: 'subscription', sub, customerId };
      }
    } else if (event.type === 'customer.subscription.paused') {
      const subscriptionId = stripeId(object.id);
      const customerId = stripeId(object.customer);
      tenant = findTenantByStripe(controlDb, { tenantId: object.metadata?.tenant_id || null, subscriptionId, customerId });
      if (tenant) action = { kind: 'subscription', sub: { ...object, status: 'paused' }, customerId };
    } else if (event.type === 'customer.subscription.resumed') {
      const subscriptionId = stripeId(object.id);
      const customerId = stripeId(object.customer);
      tenant = findTenantByStripe(controlDb, { tenantId: object.metadata?.tenant_id || null, subscriptionId, customerId });
      if (tenant) action = { kind: 'subscription', sub: { ...object, status: 'active' }, customerId };
    }

    const tenantId = tenant?.id || null;
    controlDb.exec('BEGIN IMMEDIATE');
    try {
      if (controlDb.prepare('SELECT 1 FROM billing_events WHERE event_id = ?').get(event.id)) {
        controlDb.exec('ROLLBACK');
        return { duplicate: true };
      }
      if (tenant && action) {
        const fresh = getTenantById(controlDb, tenant.id);
        if (action.kind === 'subscription') {
          if (action.customerId && !fresh.stripe_customer_id) {
            controlDb.prepare('UPDATE tenants SET stripe_customer_id = ?, updated_at = ? WHERE id = ?')
              .run(action.customerId, nowIso, fresh.id);
          }
          applySubscription(controlDb, getTenantById(controlDb, fresh.id), action.sub, config, nowIso);
        } else if (action.kind === 'customer' && action.customerId) {
          controlDb.prepare('UPDATE tenants SET stripe_customer_id = ?, billing_updated_at = ?, updated_at = ? WHERE id = ?')
            .run(action.customerId, nowIso, nowIso, fresh.id);
        } else if (action.kind === 'payment_failed') {
          applyPaymentFailure(controlDb, fresh, action, nowIso);
        }
      }
      controlDb.prepare('INSERT INTO billing_events (event_id, event_type, tenant_id, processed_at) VALUES (?, ?, ?, ?)')
        .run(event.id, event.type, tenantId, nowIso);
      controlDb.exec('COMMIT');
    } catch (error) {
      try { controlDb.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw error;
    }
    return { duplicate: false, tenant_id: tenantId };
  }

  return {
    get enabled() { return Boolean(config.enabled); },
    statusFor,
    createCheckout,
    createPortal,
    handleWebhook,
  };
}
