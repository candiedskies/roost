/** Money view: monthly statement, recurring bills and immutable settlements. */
import {
  h, pageHead, field, button, openDialog, setBusy, toast, formatCents, formatDay, emptyState, avatar, icon,
} from '/ui.js';

const SPLIT_LABELS = {
  equal: 'Equal split',
  percentage: 'By percentage',
  custom: 'Custom amounts',
  present_this_month: 'Everyone present this month',
};

const CADENCE_LABELS = {
  weekly: 'Weekly',
  fortnightly: 'Every two weeks',
  monthly: 'Monthly',
  quarterly: 'Every three months',
  yearly: 'Yearly',
};

function todayPeriod() {
  return new Date().toISOString().slice(0, 7);
}

function memberMap(members) {
  return new Map(members.map((m) => [Number(m.id ?? m.user_id), m]));
}

function memberName(map, id) {
  return map.get(Number(id))?.display_name || 'Former member';
}

function moneyTabs(activeTab, period) {
  const suffix = period ? `&period=${encodeURIComponent(period)}` : '';
  return h('nav', { class: 'tabs', 'aria-label': 'Money sections' },
    h('a', { class: 'tab', href: `/money?tab=statement${suffix}`, 'aria-current': activeTab === 'statement' ? 'page' : null }, icon('wallet', 17), 'Statement'),
    h('a', { class: 'tab', href: `/money?tab=bills${suffix}`, 'aria-current': activeTab === 'bills' ? 'page' : null }, icon('calendar', 17), 'Bills'),
    h('a', { class: 'tab', href: `/money?tab=settlements${suffix}`, 'aria-current': activeTab === 'settlements' ? 'page' : null }, icon('checkCircle', 17), 'Settlements'));
}

function lineDescription(line, membersById) {
  if (line.type === 'charge') return {
    label: `Share of ${line.bill_name}`,
    meta: `Due ${formatDay(line.due_date)}`,
  };
  if (line.type === 'paid') return {
    label: `Paid for ${line.bill_name}`,
    meta: `Due ${formatDay(line.due_date)} · covers everyone's shares`,
  };
  if (line.type === 'settlement_paid') return {
    label: `Settlement to ${memberName(membersById, line.to_user_id)}`,
    meta: line.note || formatDay((line.created_at || '').slice(0, 10)),
  };
  return {
    label: `Settlement from ${memberName(membersById, line.from_user_id)}`,
    meta: line.note || formatDay((line.created_at || '').slice(0, 10)),
  };
}

function personCard(person, membersById, monthDays) {
  const net = Number(person.net_cents || 0);
  const tone = net > 0 ? 'positive' : net < 0 ? 'negative' : 'zero';
  const caption = net > 0 ? 'is owed' : net < 0 ? 'owes the house' : 'settled';
  const memberInfo = membersById.get(Number(person.user_id));
  const lines = person.lines || [];
  return h('article', { class: 'card person-card' },
    h('div', { class: 'person-card__head' },
      avatar(person.display_name, person.avatar_color || memberInfo?.avatar_color),
      h('div', { class: 'person-card__name' }, person.display_name,
        person.active_days > 0 && person.active_days < monthDays
          ? h('span', { class: 'chip chip--gold' }, `${person.active_days} days in the house`)
          : null)),
    h('p', { class: `person-card__net person-card__net--${tone}` }, formatCents(net)),
    h('p', { class: 'person-card__caption' }, caption),
    h('details', { class: 'ledger' },
      h('summary', {}, `Line items (${lines.length})`),
      lines.length
        ? h('div', { class: 'ledger-lines' }, ...lines.map((line) => {
          const copy = lineDescription(line, membersById);
          return h('div', { class: 'ledger-line' },
            h('div', { class: 'ledger-line__main' },
              h('p', { class: 'ledger-line__label' }, copy.label),
              h('p', { class: 'ledger-line__meta' }, copy.meta)),
            h('p', { class: `ledger-line__amount ${line.amount_cents >= 0 ? 'ledger-line__amount--positive' : 'ledger-line__amount--negative'}` }, formatCents(line.amount_cents)));
        }))
        : h('p', { class: 'small muted' }, 'No activity in this month.'),
    ));
}

function statementPanel(statement, membersById, onRecord) {
  const period = statement.period;
  const people = statement.members || [];
  const [year, month] = period.split('-').map(Number);
  const monthDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const transfers = statement.suggested_transfers || [];
  return h('div', { class: 'stack' },
    h('div', { class: 'spread' },
      h('div', {},
        h('p', { class: 'card__eyebrow' }, 'One net number per person'),
        h('h2', {}, `Statement for ${period}`)),
      h('label', { class: 'field' },
        h('span', { class: 'field__label' }, 'Month'),
        h('input', {
          class: 'input', type: 'month', value: period, 'aria-label': 'Statement month',
          onchange: (event) => {
            if (event.target.value) location.assign(`/money?tab=statement&period=${encodeURIComponent(event.target.value)}`);
          },
        }))),
    transfers.length ? h('section', { class: 'card card--tint' },
      h('p', { class: 'card__eyebrow' }, 'Suggested repayments'),
      h('h2', { class: 'card__title' }, transfers.length === 1 ? 'One payment left' : `${transfers.length} payments left`),
      h('p', { class: 'card__body' }, 'Roost doesn’t send money. Record a payment only after it changes hands.'),
      ...transfers.map(transfer => h('div', { class: 'repayment' },
        h('span', {}, memberName(membersById, transfer.from_user_id), ' pays ', memberName(membersById, transfer.to_user_id)),
        h('strong', {}, formatCents(transfer.amount_cents)),
        button('Record', { class: 'btn btn--small', onclick: () => onRecord(transfer) }, 'check')))) : null,
    people.length
      ? h('div', { class: 'statement-people' }, ...people.map(person => personCard(person, membersById, monthDays)))
      : emptyState('No one to split with yet', 'Invite a housemate or partner from Settings, then add a bill.'),
    h('p', { class: 'small muted' }, 'Positive balances are owed to that person. Negative balances are what they still owe.'));
}

function billRow(bill, membersById, onEdit, onArchive) {
  const payer = membersById.get(Number(bill.payer_user_id));
  return h('article', { class: 'bill-row' },
    h('div', { class: 'bill-row__head' },
      h('div', {},
        h('p', { class: 'bill-row__title' }, bill.name),
        h('div', { class: 'cluster' },
          h('span', { class: 'chip chip--moss' }, CADENCE_LABELS[bill.cadence] || bill.cadence),
          h('span', { class: 'chip' }, SPLIT_LABELS[bill.split_rule] || bill.split_rule),
          !bill.active ? h('span', { class: 'chip chip--gold' }, 'Archived') : null)),
      h('p', { class: 'bill-row__amount' }, formatCents(bill.amount_cents))),
    h('div', { class: 'bill-row__meta' },
      h('span', {}, `Paid by ${payer?.display_name || 'a member'}`),
      h('span', {}, `Due ${bill.cadence === 'weekly' || bill.cadence === 'fortnightly' ? `weekday ${bill.due_day}` : `day ${bill.due_day}`}`),
      h('span', {}, `Starts ${formatDay(bill.starts_on)}`),
      bill.ends_on ? h('span', {}, `Ends ${formatDay(bill.ends_on)}`) : null),
    h('div', { class: 'chore-row__actions' },
      h('button', { type: 'button', class: 'btn btn--small', onclick: () => onEdit(bill) }, icon('edit', 16), 'Edit'),
      bill.active ? h('button', { type: 'button', class: 'btn btn--small btn--ghost', onclick: () => onArchive(bill) }, 'Archive') : null));
}

function shareInputs(rule, members, bill = null) {
  const map = new Map((bill?.shares || []).map((share) => [Number(share.user_id), share]));
  const wrap = h('div', { class: 'share-editor' });
  if (rule === 'equal' || rule === 'present_this_month') {
    wrap.appendChild(h('p', { class: 'field__hint' }, rule === 'equal'
      ? 'Split equally between everyone in the house on the due date.'
      : 'Split equally between everyone present that month. Mid-month joiners pay a full share; use Equal split to share from the due date.'));
    return wrap;
  }
  for (const member of members) {
    const share = map.get(Number(member.id));
    const input = rule === 'percentage'
      ? h('input', { class: 'input', type: 'number', min: '0', max: '100', step: '0.01', inputmode: 'decimal', placeholder: '0', value: share?.percent ?? '', name: `share-percent-${member.id}`, 'aria-label': `${member.display_name} percentage` })
      : h('input', { class: 'input', type: 'number', min: '0', step: '0.01', inputmode: 'decimal', placeholder: '0.00', value: share?.custom_cents !== null && share?.custom_cents !== undefined ? (Number(share.custom_cents) / 100).toFixed(2) : '', name: `share-custom-${member.id}`, 'aria-label': `${member.display_name} amount` });
    wrap.appendChild(h('div', { class: 'share-row' },
      h('span', {}, member.display_name),
      input));
  }
  wrap.appendChild(h('p', { class: 'field__hint' }, rule === 'percentage'
    ? 'Percent shares must add up to 100.'
    : 'Custom amounts must add up to the bill total.'));
  return wrap;
}

function billDialog({ app, members, bill = null, onSaved }) {
  const isEdit = Boolean(bill);
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const name = h('input', { class: 'input', type: 'text', required: true, maxlength: 120, value: bill?.name || '', placeholder: 'Rent' });
  const amount = h('input', { class: 'input', type: 'number', required: true, min: '0.01', step: '0.01', inputmode: 'decimal', value: bill ? (Number(bill.amount_cents) / 100).toFixed(2) : '', placeholder: '1200.00' });
  const cadence = h('select', { class: 'select', required: true },
    ...Object.entries(CADENCE_LABELS).map(([value, label]) => h('option', { value, selected: (bill?.cadence || 'monthly') === value }, label)));
  const dueDay = h('input', { class: 'input', type: 'number', required: true, min: '1', max: '31', value: bill?.due_day ?? '1', inputmode: 'numeric' });
  const startsOn = h('input', { class: 'input', type: 'date', required: true, value: bill?.starts_on || new Date().toISOString().slice(0, 10) });
  const payer = h('select', { class: 'select', required: true },
    ...members.map((member) => h('option', { value: String(member.id), selected: Number(bill?.payer_user_id) === Number(member.id) }, member.display_name)));
  const split = h('select', { class: 'select', required: true },
    ...Object.entries(SPLIT_LABELS).map(([value, label]) => h('option', { value, selected: (bill?.split_rule || 'equal') === value }, label)));
  const shares = h('div', { class: 'field' });
  const sharesHint = h('span', { class: 'field__hint' }, 'Choose how the bill is shared.');
  shares.append(h('span', { class: 'field__label' }, 'Shares'), h('div', { 'data-shares-host': 'true' }), sharesHint);
  function refreshShares() {
    const host = shares.querySelector('[data-shares-host]');
    host.replaceChildren(shareInputs(split.value, members, bill));
    const weekly = cadence.value === 'weekly' || cadence.value === 'fortnightly';
    dueDay.min = weekly ? '0' : '1';
    dueDay.max = weekly ? '6' : '31';
    if (weekly && Number(dueDay.value) > 6) dueDay.value = '1';
    if (!weekly && Number(dueDay.value) < 1) dueDay.value = '1';
  }
  cadence.addEventListener('change', refreshShares);
  split.addEventListener('change', () => {
    const host = shares.querySelector('[data-shares-host]');
    host.replaceChildren(shareInputs(split.value, members, null));
  });
  refreshShares();

  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    field('Bill name', name, { forId: 'bill-name' }),
    h('div', { class: 'form__row form__row--three' },
      field('Amount (€)', amount, { forId: 'bill-amount' }),
      field('Cadence', cadence, { forId: 'bill-cadence' }),
      field('Due day', dueDay, { hint: '1–31 for monthly bills, or weekday 0–6 (Sunday = 0) for weekly bills.', forId: 'bill-due' })),
    h('div', { class: 'form__row form__row--two' },
      field('Starts on', startsOn, { forId: 'bill-start' }),
      field('Who pays it', payer, { forId: 'bill-payer' })),
    field('How to split it', split, { forId: 'bill-split' }),
    shares,
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      button(isEdit ? 'Save bill' : 'Add bill', { class: 'btn btn--primary', type: 'submit' }, 'check')));
  const { dialog } = openDialog(isEdit ? 'Edit bill' : 'Add a recurring bill', form);
  function showError(message) {
    errorEl.hidden = false;
    errorEl.textContent = message;
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    const submit = form.querySelector('button[type="submit"]');
    const splitRule = split.value;
    const sharePayload = [];
    if (splitRule === 'percentage') {
      for (const member of members) {
        const input = form.querySelector(`[name="share-percent-${member.id}"]`);
        if (input && input.value !== '') sharePayload.push({ user_id: Number(member.id), percent: Number(input.value) });
      }
    } else if (splitRule === 'custom') {
      for (const member of members) {
        const input = form.querySelector(`[name="share-custom-${member.id}"]`);
        if (input) sharePayload.push({ user_id: Number(member.id), amount: input.value || '0' });
      }
    }
    const body = {
      name: name.value.trim(),
      amount: amount.value,
      cadence: cadence.value,
      due_day: Number(dueDay.value),
      starts_on: startsOn.value,
      payer_user_id: Number(payer.value),
      split_rule: splitRule,
      ...(splitRule === 'percentage' || splitRule === 'custom' ? { shares: sharePayload } : {}),
    };
    setBusy(submit, true);
    try {
      if (isEdit) await app.api(`/money/bills/${bill.id}`, { method: 'PATCH', body });
      else await app.api('/money/bills', { method: 'POST', body });
      dialog.close();
      toast(isEdit ? 'Bill updated.' : 'Bill added.', { tone: 'success' });
      onSaved();
    } catch (error) {
      showError(error.message || 'Could not save the bill.');
      setBusy(submit, false);
    }
  });
}

function settlementDialog({ app, members, onSaved, month, transfer }) {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const from = h('select', { class: 'select', required: true }, ...members.map((m) => h('option', { value: String(m.id) }, m.display_name)));
  const to = h('select', { class: 'select', required: true }, ...members.map((m) => h('option', { value: String(m.id) }, m.display_name)));
  const amount = h('input', { class: 'input', type: 'number', required: true, min: '0.01', step: '0.01', inputmode: 'decimal', placeholder: '40.00' });
  const period = h('input', { class: 'input', type: 'month', value: month, required: true });
  const note = h('input', { class: 'input', type: 'text', maxlength: 300, placeholder: 'Bank transfer' });
  if (transfer) {
    from.value = String(transfer.from_user_id);
    to.value = String(transfer.to_user_id);
    amount.value = (transfer.amount_cents / 100).toFixed(2);
  } else if (members.length > 1) to.value = String(members[1].id);
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    h('div', { class: 'form__row form__row--two' }, field('Who paid', from, { forId: 'settle-from' }), field('Who received', to, { forId: 'settle-to' })),
    h('div', { class: 'form__row form__row--two' }, field('Amount (€)', amount, { forId: 'settle-amount' }), field('Month', period, { forId: 'settle-period' })),
    field('Note (optional)', note, { forId: 'settle-note' }),
    h('p', { class: 'field__hint' }, 'Settlements are append-only. Once recorded, the history stays exactly as it is.'),
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      button('Record settlement', { class: 'btn btn--primary', type: 'submit' }, 'check')));
  const { dialog } = openDialog('Record a settlement', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    const submit = form.querySelector('button[type="submit"]');
    setBusy(submit, true);
    try {
      await app.api('/money/settlements', { method: 'POST', body: {
        from_user_id: Number(from.value), to_user_id: Number(to.value), amount: amount.value,
        period: period.value, note: note.value.trim() || null,
      } });
      dialog.close();
      toast('Settlement recorded.', { tone: 'success' });
      onSaved();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not record the settlement.';
      setBusy(submit, false);
    }
  });
}

export async function renderMoneyView(ctx) {
  const { app, t } = ctx;
  const params = new URLSearchParams(location.search);
  const tab = ['statement', 'bills', 'settlements'].includes(params.get('tab')) ? params.get('tab') : 'statement';
  const period = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.get('period') || '') ? params.get('period') : todayPeriod();
  const [billsResult, householdResult, statementResult, settlementsResult] = await Promise.all([
    app.api('/money/bills'),
    app.api('/household'),
    app.api(`/money/statement/${period}`),
    app.api(`/money/settlements${tab === 'settlements' ? `?period=${encodeURIComponent(period)}` : ''}`),
  ]);
  const members = householdResult.data.members || [];
  const membersById = memberMap([...members, ...(statementResult.data.members || [])]);
  const record = transfer => settlementDialog({
    app, month: period, transfer,
    members: Array.from(membersById, ([id, member]) => ({ id, display_name: member.display_name })),
    onSaved: () => app.renderRoute(),
  });
  const bills = billsResult.data;
  const settlements = settlementsResult.data;
  const head = pageHead({
    eyebrow: t('nav.money'),
    title: t('money.title'),
    lede: t('money.lede'),
    actions: [
      button('Add bill', { class: 'btn btn--primary', onclick: () => billDialog({ app, members, onSaved: () => app.renderRoute() }) }, 'plus'),
      button('Record settlement', { class: 'btn', onclick: () => record() }, 'check'),
    ],
  });
  let body;
  if (tab === 'bills') {
    body = h('div', { class: 'stack' },
      h('div', { class: 'card' },
        bills.length
          ? bills.map((bill) => billRow(bill, membersById,
            (current) => billDialog({ app, members, bill: current, onSaved: () => app.renderRoute() }),
            async (current) => {
              try {
                await app.api(`/money/bills/${current.id}`, { method: 'DELETE' });
                toast('Bill archived. Past charges stay in history.', { tone: 'success' });
                app.renderRoute();
              } catch (error) { toast(error.message || 'Could not archive the bill.', { tone: 'danger' }); }
            }))
          : emptyState('No recurring bills yet', 'Add rent, utilities, internet or a shared subscription. Each bill can use its own split rule.')),
      h('p', { class: 'small muted' }, 'Editing a bill changes future charges. Charges already generated keep their history.'));
  } else if (tab === 'settlements') {
    body = h('div', { class: 'stack' },
      h('div', { class: 'card' },
        h('div', { class: 'spread' }, h('h2', {}, `Settlements in ${period}`), h('a', { class: 'btn btn--small', href: `/money?tab=statement&period=${encodeURIComponent(period)}` }, 'Back to statement')),
        settlements.length
          ? h('div', { class: 'mini-list' }, ...settlements.map((settlement) => h('div', { class: 'mini-row' },
            h('div', { class: 'mini-row__main' },
              h('p', { class: 'mini-row__title' }, `${memberName(membersById, settlement.from_user_id)} paid ${memberName(membersById, settlement.to_user_id)}`),
              h('p', { class: 'mini-row__meta' }, `${settlement.period} · ${formatDay((settlement.created_at || '').slice(0, 10))}${settlement.note ? ` · ${settlement.note}` : ''}`)),
            h('p', { class: 'mini-row__value' }, formatCents(settlement.amount_cents)))))
          : emptyState('No settlements this month', 'When someone pays another person back, record it here so the statement can settle to zero.')),
      h('p', { class: 'small muted' }, 'Settlement history is immutable. Record a correction as a new settlement instead of editing an old one.'));
  } else {
    body = statementPanel(statementResult.data, membersById, record);
  }
  const node = h('div', {}, head, moneyTabs(tab, period), body);
  const newParam = params.get('new');
  if (newParam === 'bill' && members.length && ctx.isCurrent()) {
    params.delete('new');
    history.replaceState({}, '', params.size ? `/money?${params}` : '/money');
    setTimeout(() => {
      if (ctx.isCurrent()) billDialog({ app, members, onSaved: () => app.renderRoute() });
    }, 0);
  }
  return node;
}
