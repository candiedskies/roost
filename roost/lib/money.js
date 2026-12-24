/** Integer-cent allocation helpers. Money is always integer minor units. */

/**
 * Split `amountCents` over `weights` using largest remainder.
 * The returned values are whole cents and always sum to amountCents.
 */
export function allocateCents(amountCents, weights) {
  const amount = Math.round(amountCents);
  const count = weights.length;
  if (!Number.isInteger(amount) || amount < 0) throw new Error('amount must be a non-negative whole number');
  if (count === 0) return [];
  const clean = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const total = clean.reduce((sum, w) => sum + w, 0);
  const effective = total > 0 ? clean : clean.map(() => 1);
  const effectiveTotal = total > 0 ? total : count;
  const exact = effective.map((w) => (amount * w) / effectiveTotal);
  const floors = exact.map((value) => Math.floor(value));
  let remaining = amount - floors.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, fraction: value - floors[index] }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let i = 0; remaining > 0 && i < order.length; i++, remaining--) {
    floors[order[i].index] += 1;
  }
  return floors;
}

export function parseEuroToCents(value) {
  const raw = typeof value === 'number' ? value.toFixed(2) : String(value ?? '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw new Error('Enter an amount with at most two decimals');
  const [whole, decimals = ''] = raw.split('.');
  const cents = Number(whole) * 100 + Number((decimals + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error('Amount must be greater than zero');
  return cents;
}

export function formatCents(cents, currency = 'EUR', locale = 'en') {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(Number(cents) / 100);
  } catch {
    return `${(Number(cents) / 100).toFixed(2)} ${currency}`;
  }
}
