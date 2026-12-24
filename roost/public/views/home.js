/** Home dashboard: mode-composed cards with a calm, editorial hierarchy. */
import {
  h, pageHead, formatCents, formatDay, formatDateTime, relativeDays, emptyState, icon,
} from '/ui.js';

function greeting(date) {
  const hour = new Date().getHours();
  if (hour < 5) return 'Still up';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function cardShell({ eyebrow = null, title = null, className = '', body = [], footer = null }) {
  const children = [];
  if (eyebrow) children.push(h('p', { class: 'card__eyebrow' }, eyebrow));
  if (title) children.push(h('h2', { class: 'card__title' }, title));
  for (const item of body) if (item) children.push(item);
  if (footer) children.push(footer);
  return h('section', { class: ['card', className] }, ...children);
}

function statementCard(card, t) {
  const net = Number(card.net_cents || 0);
  const tone = net > 0 ? 'positive' : net < 0 ? 'negative' : 'zero';
  const caption = net > 0 ? 'The house owes you' : net < 0 ? 'You owe the house' : 'All square for this month';
  return h('section', { class: 'card card--ink statement-hero span-two-thirds' },
    h('div', {},
      h('p', { class: 'card__eyebrow' }, `${t('money.statement')} · ${card.period}`),
      h('p', { class: `statement-hero__value statement-hero__value--${tone}` }, formatCents(net)),
      h('p', { class: 'statement-hero__caption' }, caption)),
    h('div', { class: 'statement-hero__footer' },
      h('a', { class: 'btn', href: '/money' }, 'Open statement'),
      card.people_with_balance
        ? h('span', { class: 'chip chip--gold' }, `${card.people_with_balance} ${card.people_with_balance === 1 ? 'person' : 'people'} with a balance`)
        : h('span', { class: 'chip chip--moss' }, 'Settled')));
}

function billsCard(card, t) {
  const next = card.next;
  return cardShell({
    eyebrow: t('money.bills'),
    title: card.count ? `${card.count} recurring ${card.count === 1 ? 'bill' : 'bills'}` : 'No recurring bills yet',
    className: 'span-third',
    body: [
      next ? h('div', { class: 'mini-list' },
        h('div', { class: 'mini-row' },
          h('div', { class: 'mini-row__main' },
            h('p', { class: 'mini-row__title' }, next.bill_name),
            h('p', { class: 'mini-row__meta' }, `Next due ${formatDay(next.due_date)} · ${relativeDays(next.days_until ?? 0, t)}`)),
          h('p', { class: 'mini-row__value' }, formatCents(next.amount_cents)))) : h('p', { class: 'card__body' }, 'Add rent, utilities or subscriptions so everyone sees the same share.'),
    ],
    footer: h('div', { class: 'cluster' }, h('a', { class: 'btn btn--small', href: '/money?tab=bills' }, 'Manage bills')),
  });
}

function choresCard(card, t) {
  return cardShell({
    eyebrow: t('nav.chores'),
    title: card.mine_count ? `${card.mine_count} ${card.mine_count === 1 ? 'chore' : 'chores'} on your plate` : 'Nothing assigned right now',
    className: 'span-half',
    body: [
      card.mine_count
        ? h('div', { class: 'mini-list' }, ...card.mine.map((chore) => h('div', { class: 'mini-row' },
          h('div', { class: 'mini-row__main' },
            h('p', { class: 'mini-row__title' }, chore.title),
            h('p', { class: 'mini-row__meta' }, `${chore.points} ${chore.points === 1 ? 'point' : 'points'}`)))))
        : h('p', { class: 'card__body' }, 'The house is caught up. Chores stay fair through weights and history, not a leaderboard.'),
    ],
    footer: h('div', { class: 'spread' },
      h('span', { class: 'small muted' }, `${card.points || 0} weighted points waiting`),
      h('a', { class: 'btn btn--small', href: '/chores' }, 'Open chores')),
  });
}

function suppliesCard(card, t) {
  return cardShell({
    eyebrow: t('nav.supplies'),
    title: card.total ? `${card.total} ${card.total === 1 ? 'supply' : 'supplies'} tracked` : 'No supplies tracked yet',
    className: 'span-half',
    body: [
      h('p', { class: 'card__body' }, card.not_on_shopping_list
        ? `${card.not_on_shopping_list} not on the shopping list. Supplies live apart from groceries; add them with one tap.`
        : 'Everything has a place on the shopping list. Supplies stay separate from groceries.'),
    ],
    footer: h('div', { class: 'cluster' }, h('a', { class: 'btn btn--small', href: '/supplies' }, 'Open supplies')),
  });
}

function calendarCard(card, t) {
  const next = card.next;
  return cardShell({
    eyebrow: t('nav.calendar'),
    title: card.upcoming_count ? `${card.upcoming_count} upcoming ${card.upcoming_count === 1 ? 'event' : 'events'}` : 'Nothing on the calendar',
    className: 'span-half',
    body: [
      next ? h('div', { class: 'mini-list' },
        h('div', { class: 'mini-row' },
          h('div', { class: 'mini-row__main' },
            h('p', { class: 'mini-row__title' }, next.title),
            h('p', { class: 'mini-row__meta' }, next.all_day ? formatDay(next.starts_at) : formatDateTime(next.starts_at))))) : h('p', { class: 'card__body' }, 'Shared plans and reminders will show up here.'),
    ],
    footer: h('a', { class: 'btn btn--small', href: '/calendar' }, 'Open calendar'),
  });
}

function notesCard(card, t) {
  return cardShell({
    eyebrow: t('nav.notes'),
    title: card.count ? `${card.count} ${card.count === 1 ? 'note' : 'notes'}` : 'No notes yet',
    className: 'span-half',
    body: [
      card.recent.length
        ? h('div', { class: 'mini-list' }, ...card.recent.map((note) => h('div', { class: 'mini-row' },
          h('div', { class: 'mini-row__main' },
            h('p', { class: 'mini-row__title' }, note.title || 'Untitled note'),
            h('p', { class: 'mini-row__meta' }, note.pinned ? 'Pinned' : 'Recent')))))
        : h('p', { class: 'card__body' }, 'Pinned reminders, door codes and house notes stay where everyone can find them.'),
    ],
    footer: h('a', { class: 'btn btn--small', href: '/notes' }, 'Open notes'),
  });
}

function countdownCard(card, t) {
  const next = card.next;
  return cardShell({
    eyebrow: t('nav.dates'),
    title: next ? next.title : 'No date saved yet',
    className: 'span-half',
    body: next ? [
      h('p', { class: 'countdown-number' }, relativeDays(next.days_until, t)),
      h('p', { class: 'card__body' }, formatDay(next.date, { withYear: true })),
    ] : [h('p', { class: 'card__body' }, 'Add a birthday, anniversary or a day that matters to both of you.')],
    footer: h('a', { class: 'btn btn--small', href: '/us/dates' }, 'Open dates'),
  });
}

function onThisDayCard(card, t) {
  return cardShell({
    eyebrow: `${t('nav.memories')} · ${formatDay(card.date)}`,
    title: card.count ? `${card.count} ${card.count === 1 ? 'memory' : 'memories'} from this day` : 'On this day',
    className: 'span-half',
    body: [
      card.memories.length
        ? h('div', { class: 'mini-list' }, ...card.memories.map((memory) => h('div', { class: 'mini-row' },
          h('div', { class: 'mini-row__main' },
            h('p', { class: 'mini-row__title' }, memory.title),
            h('p', { class: 'mini-row__meta' }, formatDay(memory.occurred_on, { withYear: true }))))))
        : h('p', { class: 'card__body' }, 'Some days are worth keeping. Add a memory and it will come back around next year.'),
    ],
    footer: h('a', { class: 'btn btn--small', href: '/us/memories' }, 'Open memory timeline'),
  });
}

function checkinCard(card, t) {
  return cardShell({
    eyebrow: t('nav.checkin'),
    title: card.enabled ? (card.done ? 'You checked in this week' : 'A quiet moment for the two of you') : 'Weekly check-in is off',
    className: 'span-half',
    body: [
      h('p', { class: 'card__body' }, card.enabled
        ? (card.done ? 'Your note is saved for this week. Change it any time before the week turns.' : 'A short note about the week, what felt good and what needs room.')
        : 'Optional and off by default. Turn it on in Settings when you want a weekly pause.'),
    ],
    footer: h('div', { class: 'cluster' },
      card.enabled ? h('a', { class: 'btn btn--small btn--primary', href: '/us/checkin' }, card.done ? 'Edit check-in' : 'Open check-in') : h('a', { class: 'btn btn--small', href: '/settings' }, 'Open settings')),
  });
}

function goalsCard(card, t) {
  return cardShell({
    eyebrow: t('nav.goals'),
    title: card.open_count ? `${card.open_count} shared ${card.open_count === 1 ? 'goal' : 'goals'}` : 'No shared goals yet',
    className: 'span-half',
    body: card.goals.length ? card.goals.map((goal) => h('div', { class: 'progress-row' },
      h('div', { class: 'progress-row__bar' }, h('span', {}, goal.title), h('span', {}, `${goal.progress_percent}%`)),
      h('progress', { value: goal.progress_percent, max: '100', 'aria-label': `${goal.title}: ${goal.progress_percent}%` }))) : [h('p', { class: 'card__body' }, 'A trip fund, a cooking streak, a shared savings target: small progress counts.')],
    footer: h('a', { class: 'btn btn--small', href: '/us/goals' }, 'Open goals'),
  });
}

export async function renderHomeView(ctx) {
  const result = await ctx.app.api('/dashboard');
  const data = result.data;
  const t = ctx.t;
  const cards = [];
  for (const card of data.cards) {
    if (card.type === 'statement') cards.push(statementCard(card, t));
    else if (card.type === 'bills') cards.push(billsCard(card, t));
    else if (card.type === 'chores') cards.push(choresCard(card, t));
    else if (card.type === 'supplies') cards.push(suppliesCard(card, t));
    else if (card.type === 'calendar') cards.push(calendarCard(card, t));
    else if (card.type === 'notes') cards.push(notesCard(card, t));
    else if (card.type === 'countdown') cards.push(countdownCard(card, t));
    else if (card.type === 'on_this_day') cards.push(onThisDayCard(card, t));
    else if (card.type === 'checkin') cards.push(checkinCard(card, t));
    else if (card.type === 'goals') cards.push(goalsCard(card, t));
  }
  const today = data.date || new Date().toISOString().slice(0, 10);
  const head = pageHead({
    eyebrow: `${greeting(today)} · ${formatDay(today, { withYear: true })}`,
    title: `${data.user.display_name.split(' ')[0]}, your house is in order.`,
    lede: t('brand.tagline'),
    actions: [
      h('a', { class: 'btn btn--primary', href: '/money?new=bill' }, icon('plus', 18), 'Add a bill'),
      h('a', { class: 'btn', href: '/chores?new=1' }, icon('plus', 18), 'Add a chore'),
    ],
  });
  if (!cards.length) {
    return h('div', {}, head, emptyState('A quiet house', 'Turn on modules in Settings or start with a bill, a chore or a note.'));
  }
  return h('div', {}, head, h('div', { class: 'dashboard-grid' }, ...cards));
}
