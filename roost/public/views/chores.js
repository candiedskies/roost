/** Chores, fair shares and swap requests. No leaderboard, no ranking. */
import {
  h, pageHead, field, button, openDialog, setBusy, toast, formatDay, emptyState, avatar, icon,
} from '/ui.js';

const CADENCE = { once: 'One time', weekly: 'Weekly', monthly: 'Monthly' };

function fairnessWindowCard(window, t) {
  const title = window.key === 'month' ? 'Last month' : 'Last quarter';
  return h('section', { class: 'card fairness-window' },
    h('div', { class: 'fairness-window__title' },
      h('h3', {}, title),
      h('span', { class: 'chip' }, `${window.total_points} pts`)),
    h('p', { class: 'small muted' }, `${formatDay(window.from)} – ${formatDay(window.to)}`),
    ...window.people.map((person) => h('div', { class: 'fairness-person' },
      h('div', { class: 'fairness-person__head' },
        avatar(person.display_name),
        h('span', { class: 'fairness-person__name' }, person.display_name, !person.active ? h('span', { class: 'chip chip--gold' }, 'former') : null),
        h('span', { class: 'fairness-person__percent' }, `${person.share_percent}%`)),
      h('progress', { class: 'moss', value: person.share_percent, max: '100', 'aria-label': `${person.display_name} share: ${person.share_percent}%` }),
      h('p', { class: 'fairness-person__meta' }, `${person.points} weighted ${person.points === 1 ? 'point' : 'points'} from ${person.completions} ${person.completions === 1 ? 'completion' : 'completions'}`))),
    window.total_points === 0 ? h('p', { class: 'small muted' }, 'No completed chores in this window yet.') : null);
}

function choreRow(chore, ctx, members) {
  const isMine = Number(chore.assigned_user_id) === Number(ctx.state.session.user.id);
  const order = [...members].sort((a, b) => a.id - b.id);
  const next = order.find(member => member.id > chore.assigned_user_id) || order[0];
  return h('article', { class: 'chore-row' },
    h('div', { class: 'chore-row__main' },
      h('p', { class: 'chore-row__title' }, chore.title),
      h('div', { class: 'cluster' },
        h('span', { class: 'chip' }, `${chore.points} ${chore.points === 1 ? 'point' : 'points'}`),
        h('span', { class: 'chip chip--moss' }, CADENCE[chore.cadence] || chore.cadence),
        h('span', { class: 'chip' }, chore.assigned_name || 'Unassigned'),
        chore.rotating ? h('span', { class: 'chip chip--gold' }, order.length > 1 ? `Next: ${next.display_name}` : 'Rotation on') : null),
      h('p', { class: 'chore-row__meta' }, chore.last_completed_at ? `Last completed ${formatDay(chore.last_completed_at.slice(0, 10))}` : 'Not completed yet'),
      h('div', { class: 'chore-row__actions' },
        h('button', { type: 'button', class: 'btn btn--small btn--primary', onclick: (event) => completeChore(ctx, chore, event.currentTarget) }, icon('check', 16), 'Mark done'),
        isMine ? h('button', { type: 'button', class: 'btn btn--small', onclick: () => askSwap(ctx, chore, members) }, 'Ask to swap') : null,
        h('button', { type: 'button', class: 'btn btn--small btn--ghost', onclick: () => editChore(ctx, chore, members) }, icon('edit', 16), 'Edit'),
        h('button', { type: 'button', class: 'btn btn--small btn--ghost', onclick: () => archiveChore(ctx, chore) }, 'Archive'))));
}

async function completeChore(ctx, chore, control) {
  setBusy(control, true);
  try {
    await ctx.app.api(`/chores/${chore.id}/complete`, { method: 'POST', body: {} });
    toast(`Logged “${chore.title}” (${chore.points} pts).`, { tone: 'success' });
    ctx.app.renderRoute();
  } catch (error) {
    setBusy(control, false);
    toast(error.message || 'Could not log the chore.', { tone: 'danger' });
  }
}

async function archiveChore(ctx, chore) {
  try {
    await ctx.app.api(`/chores/${chore.id}`, { method: 'DELETE' });
    toast('Chore archived. Its history stays.', { tone: 'success' });
    ctx.app.renderRoute();
  } catch (error) {
    toast(error.message || 'Could not archive the chore.', { tone: 'danger' });
  }
}

function choreForm(ctx, { chore = null, members, onSaved }) {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const title = h('input', { class: 'input', type: 'text', required: true, maxlength: 140, value: chore?.title || '', placeholder: 'Take out the bins' });
  const points = h('input', { class: 'input', type: 'number', required: true, min: '1', max: '100', step: '1', value: chore?.points ?? 1 });
  const cadence = h('select', { class: 'select' }, ...Object.entries(CADENCE).map(([value, label]) => h('option', { value, selected: (chore?.cadence || 'weekly') === value }, label)));
  const assigned = h('select', { class: 'select' }, h('option', { value: '' }, 'Unassigned'),
    ...members.map((member) => h('option', { value: String(member.id), selected: Number(chore?.assigned_user_id) === Number(member.id) }, member.display_name)));
  const rotate = h('input', { type: 'checkbox', checked: chore?.rotating });
  const rotation = h('label', { class: 'checkbox-row', hidden: cadence.value === 'once' }, rotate,
    h('span', {}, 'Rotate after each completion',
      h('span', { class: 'field__hint' }, 'Everyone takes a turn in joining order. Choose who starts, or leave it to the first member.')));
  cadence.addEventListener('change', () => { rotation.hidden = cadence.value === 'once'; });
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    field('Chore', title, { forId: 'chore-title' }),
    h('div', { class: 'form__row form__row--three' },
      field('Weight (points)', points, { hint: 'A heavier chore carries more points. This is a weight, not a scoreboard.', forId: 'chore-points' }),
      field('Cadence', cadence, { forId: 'chore-cadence' }),
      field('Assigned to', assigned, { forId: 'chore-assigned' })),
    rotation,
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      button(chore ? 'Save chore' : 'Add chore', { class: 'btn btn--primary', type: 'submit' }, 'check')));
  const { dialog } = openDialog(chore ? 'Edit chore' : 'Add a chore', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    const submit = form.querySelector('button[type="submit"]');
    setBusy(submit, true);
    const body = {
      title: title.value.trim(), points: Number(points.value), cadence: cadence.value,
      assigned_user_id: assigned.value ? Number(assigned.value) : null,
      rotating: rotate.checked && cadence.value !== 'once',
    };
    try {
      if (chore) await ctx.app.api(`/chores/${chore.id}`, { method: 'PATCH', body });
      else await ctx.app.api('/chores', { method: 'POST', body });
      dialog.close();
      toast(chore ? 'Chore updated.' : 'Chore added.', { tone: 'success' });
      onSaved();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not save the chore.';
      setBusy(submit, false);
    }
  });
}

function editChore(ctx, chore, members) {
  choreForm(ctx, { chore, members, onSaved: () => ctx.app.renderRoute() });
}

function askSwap(ctx, chore, members) {
  const eligible = members.filter((member) => Number(member.id) !== Number(ctx.state.session.user.id));
  if (!eligible.length) return toast('There is no one else to swap with yet.', { tone: 'danger' });
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const target = h('select', { class: 'select' }, ...eligible.map((member) => h('option', { value: String(member.id) }, member.display_name)));
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    h('p', { class: 'muted' }, `Ask someone to take over “${chore.title}”. They can accept or decline; nothing changes until they accept.`),
    field('Swap with', target, { forId: 'swap-target' }),
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      button('Send swap request', { class: 'btn btn--primary', type: 'submit' }, 'check')));
  const { dialog } = openDialog('Ask to swap a chore', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    setBusy(submit, true);
    try {
      await ctx.app.api(`/chores/${chore.id}/swaps`, { method: 'POST', body: { to_user_id: Number(target.value) } });
      dialog.close();
      toast('Swap request sent.', { tone: 'success' });
      ctx.app.renderRoute();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not send the swap request.';
      setBusy(submit, false);
    }
  });
}

function swapRow(swap, ctx) {
  const statusChip = swap.status === 'proposed' ? h('span', { class: 'chip chip--gold' }, 'Waiting')
    : swap.status === 'accepted' ? h('span', { class: 'chip chip--moss' }, 'Accepted')
      : h('span', { class: 'chip' }, swap.status === 'declined' ? 'Declined' : 'Cancelled');
  return h('div', { class: 'mini-row' },
    h('div', { class: 'mini-row__main' },
      h('p', { class: 'mini-row__title' }, swap.chore_title),
      h('p', { class: 'mini-row__meta' }, `${swap.from_name} → ${swap.to_name} · ${formatDay((swap.created_at || '').slice(0, 10))}`),
      h('div', { class: 'cluster' }, statusChip,
        swap.can_accept ? h('button', { type: 'button', class: 'btn btn--small btn--primary', onclick: () => answerSwap(ctx, swap, 'accept') }, 'Accept') : null,
        swap.can_decline ? h('button', { type: 'button', class: 'btn btn--small btn--ghost', onclick: () => answerSwap(ctx, swap, 'decline') }, 'Decline') : null)));
}

async function answerSwap(ctx, swap, action) {
  try {
    await ctx.app.api(`/chores/swaps/${swap.id}/${action}`, { method: 'POST', body: {} });
    toast(action === 'accept' ? 'Swap accepted. The chore moved.' : 'Swap declined.', { tone: action === 'accept' ? 'success' : '' });
    ctx.app.renderRoute();
  } catch (error) {
    toast(error.message || 'Could not answer the swap request.', { tone: 'danger' });
  }
}

export async function renderChoresView(ctx) {
  const { app, t } = ctx;
  const [choresResult, householdResult, fairnessResult, historyResult, swapsResult] = await Promise.all([
    app.api('/chores'), app.api('/household'), app.api('/fairness'), app.api('/chores/completions?limit=30'), app.api('/chores/swaps'),
  ]);
  const chores = choresResult.data;
  const members = householdResult.data.members || [];
  const fairness = fairnessResult.data;
  const history = historyResult.data;
  const swaps = swapsResult.data;
  const pending = swaps.filter((swap) => swap.status === 'proposed');
  const resolved = swaps.filter((swap) => swap.status !== 'proposed').slice(0, 5);
  const head = pageHead({
    eyebrow: t('nav.chores'),
    title: t('chores.title'),
    lede: t('chores.lede'),
    actions: [button('Add chore', { class: 'btn btn--primary', onclick: () => choreForm(ctx, { members, onSaved: () => app.renderRoute() }) }, 'plus')],
  });
  const body = h('div', {},
    h('div', { class: 'dashboard-grid' },
      h('section', { class: 'card span-two-thirds' },
        h('div', { class: 'card__eyebrow' }, 'Chore board'),
        h('h2', { class: 'card__title' }, chores.length ? `${chores.length} active ${chores.length === 1 ? 'chore' : 'chores'}` : 'No chores yet'),
        chores.length ? chores.map((chore) => choreRow(chore, ctx, members)) : emptyState('A clean slate', 'Add the things that keep the house running. Give the heavier jobs more weight.')),
      h('section', { class: 'card span-third' },
        h('div', { class: 'card__eyebrow' }, 'Swaps'),
        h('h2', { class: 'card__title' }, pending.length ? `${pending.length} waiting for an answer` : 'No swaps waiting'),
        pending.length ? pending.map((swap) => swapRow(swap, ctx)) : h('p', { class: 'card__body' }, 'If a chore lands on the wrong week, ask someone to take it over. Nothing moves until they accept.'),
        resolved.length ? h('details', { class: 'ledger' }, h('summary', {}, 'Recent answers'), resolved.map((swap) => swapRow(swap, ctx))) : null),
      h('div', { class: 'span-wide' },
        h('div', { class: 'section-title' }, h('h2', {}, 'Fair share'), h('span', { class: 'section-title__note' }, 'Weights and completion history. No leaderboard.')),
        h('div', { class: 'fairness-grid' },
          fairnessWindowCard(fairness.month, t),
          fairnessWindowCard(fairness.quarter, t))),
      h('section', { class: 'card span-half' },
        h('div', { class: 'card__eyebrow' }, 'Completion history'),
        h('h2', { class: 'card__title' }, history.length ? 'Recently logged' : 'Nothing logged yet'),
        history.length ? h('div', { class: 'mini-list' }, ...history.map((entry) => h('div', { class: 'mini-row' },
          h('div', { class: 'mini-row__main' },
            h('p', { class: 'mini-row__title' }, entry.chore_title),
            h('p', { class: 'mini-row__meta' }, `${entry.completed_by_name} · ${formatDay(entry.completed_at.slice(0, 10))}`)),
          h('span', { class: 'chip chip--moss' }, `${entry.points} pts`))))
          : h('p', { class: 'card__body' }, 'Every completion is stored with its weight and the person who did it, so fairness can always be reconciled.')),
      h('section', { class: 'card span-half' },
        h('div', { class: 'card__eyebrow' }, 'How fair share works'),
        h('h2', { class: 'card__title' }, 'Points, not prizes'),
        h('p', { class: 'card__body' }, 'Each chore carries a weight. A completed chore adds that weight to the person who did it. The fairness share is simply their points divided by everyone’s points in the last month or quarter. Nothing is ranked; the point is a conversation, not a scoreboard.'),
        h('p', { class: 'small muted' }, 'Weights are part of the chore; completion history keeps the weight it was logged with.'))));
  if (new URLSearchParams(location.search).has('new') && ctx.isCurrent()) {
    window.history.replaceState({}, '', '/chores');
    setTimeout(() => {
      if (ctx.isCurrent()) choreForm(ctx, { members, onSaved: () => app.renderRoute() });
    }, 0);
  }
  return h('div', {}, head, body);
}
