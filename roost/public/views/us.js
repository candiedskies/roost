/** Relationship beta views: dates, journal, memories, ideas, goals and check-ins. */
import {
  h, pageHead, field, button, openDialog, setBusy, toast, formatDay, formatDateTime, relativeDays,
  emptyState, icon, confirmDialog, todayIso,
} from '/ui.js';

const MODULES = [
  { key: 'dates', path: '/us/dates', labelKey: 'nav.dates', icon: 'calendar' },
  { key: 'journal', path: '/us/journal', labelKey: 'nav.journal', icon: 'book' },
  { key: 'memories', path: '/us/memories', labelKey: 'nav.memories', icon: 'sparkles' },
  { key: 'ideas', path: '/us/ideas', labelKey: 'nav.ideas', icon: 'flag' },
  { key: 'goals', path: '/us/goals', labelKey: 'nav.goals', icon: 'target' },
  { key: 'checkins', path: '/us/checkin', labelKey: 'nav.checkin', icon: 'checkCircle' },
];

function enabledSet(ctx) {
  return new Set(ctx.state.household?.enabled_modules || []);
}

function usTabs(ctx, activePath) {
  const enabled = enabledSet(ctx);
  const tabs = MODULES.filter((mod) => enabled.has(mod.key));
  if (!tabs.length) return null;
  return h('nav', { class: 'tabs', 'aria-label': 'Relationship sections' },
    ...tabs.map((mod) => h('a', {
      class: 'tab', href: mod.path,
      'aria-current': activePath === mod.path ? 'page' : null,
    }, icon(mod.icon, 17), ctx.t(mod.labelKey))));
}

function disabledUs(ctx, mod) {
  return h('div', {},
    pageHead({ eyebrow: ctx.t('nav.us'), title: ctx.t(`${mod.key}.title`), lede: 'This part is turned off for your household.' }),
    emptyState('Not switched on right now', 'Turn this relationship section on from Settings when you want it.', h('a', { class: 'btn btn--primary', href: '/settings' }, 'Open settings')));
}

async function renderUsIndex(ctx) {
  const enabled = enabledSet(ctx);
  const cards = MODULES.filter((mod) => enabled.has(mod.key)).map((mod) => h('a', { class: 'quick-action', href: mod.path },
    h('span', { class: 'cluster' }, h('span', { class: 'icon-btn icon-btn--ghost', 'aria-hidden': 'true' }, icon(mod.icon, 20)), h('span', {}, ctx.t(mod.labelKey))),
    icon('chevronRight', 18)));
  return h('div', {},
    pageHead({ eyebrow: ctx.t('nav.us'), title: ctx.t('us.title'), lede: ctx.t('us.lede') }),
    cards.length ? h('div', { class: 'card' }, h('p', { class: 'card__eyebrow' }, 'For the two of you'), h('div', { class: 'quick-actions' }, ...cards)) : emptyState('A private space', 'Relationship sections are off in this household. Turn them on in Settings.'),
    h('p', { class: 'small muted' }, 'Private to your household. There are no public profiles and no sharing links.'));
}

// ---------- Important dates ----------
function dateRow(ctx, item) {
  const days = Number(item.days_until);
  return h('article', { class: 'item-row' },
    h('div', { class: 'event-date', 'aria-hidden': 'true' },
      h('span', { class: 'event-date__month' }, item.next_occurrence ? item.next_occurrence.slice(5, 7) : '—'),
      h('span', { class: 'event-date__day' }, item.next_occurrence ? item.next_occurrence.slice(8, 10) : '—')),
    h('div', { class: 'item-row__main' },
      h('div', { class: 'cluster' },
        h('p', { class: 'item-row__title' }, item.title),
        item.recurs_yearly ? h('span', { class: 'chip' }, 'Every year') : null),
      h('p', { class: 'item-row__meta' }, item.next_occurrence
        ? `${formatDay(item.next_occurrence, { withYear: true })} · ${relativeDays(Math.max(0, days), ctx.t)}`
        : `${formatDay(item.event_date, { withYear: true })} · passed`),
      item.notes ? h('p', { class: 'item-row__meta break' }, item.notes) : null),
    h('div', { class: 'cluster' },
      h('button', { type: 'button', class: 'icon-btn icon-btn--ghost', 'aria-label': `Edit ${item.title}`, onclick: () => dateDialog(ctx, item) }, icon('edit', 18)),
      h('button', { type: 'button', class: 'icon-btn icon-btn--ghost', 'aria-label': `Delete ${item.title}`, onclick: () => deleteDate(ctx, item) }, icon('trash', 18))));
}

async function deleteDate(ctx, item) {
  await confirmDialog({
    title: 'Delete this date?',
    message: `“${item.title}” will be removed from your important dates.`,
    confirmLabel: 'Delete date', danger: true,
    onConfirm: async () => {
      await ctx.app.api(`/relationship/dates/${item.id}`, { method: 'DELETE' });
      toast('Date deleted.', { tone: 'success' });
      ctx.app.renderRoute();
    },
  });
}

function dateDialog(ctx, item = null) {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const title = h('input', { class: 'input', type: 'text', required: true, maxlength: 120, value: item?.title || '', placeholder: 'First date' });
  const eventDate = h('input', { class: 'input', type: 'date', required: true, value: item?.event_date || todayIso() });
  const recurs = h('input', { type: 'checkbox', checked: item ? item.recurs_yearly : true });
  const notes = h('textarea', { class: 'textarea', maxlength: 2000, placeholder: 'Why this day matters…' }, item?.notes || '');
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    field('What is the day?', title, { forId: 'date-title' }),
    field('Date', eventDate, { forId: 'date-when' }),
    h('label', { class: 'checkbox-row' }, recurs, h('span', {}, 'Repeat every year')),
    field('Note (optional)', notes, { forId: 'date-notes' }),
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      button(item ? 'Save date' : 'Add date', { class: 'btn btn--primary', type: 'submit' }, 'check')));
  const { dialog } = openDialog(item ? 'Edit important date' : 'Add an important date', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    const submit = form.querySelector('button[type="submit"]');
    setBusy(submit, true);
    const body = { title: title.value.trim(), event_date: eventDate.value, recurs_yearly: recurs.checked, notes: notes.value.trim() || null };
    try {
      if (item) await ctx.app.api(`/relationship/dates/${item.id}`, { method: 'PATCH', body });
      else await ctx.app.api('/relationship/dates', { method: 'POST', body });
      dialog.close();
      toast(item ? 'Date saved.' : 'Date added.', { tone: 'success' });
      ctx.app.renderRoute();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not save the date.';
      setBusy(submit, false);
    }
  });
}

async function renderDates(ctx) {
  if (!enabledSet(ctx).has('dates')) return disabledUs(ctx, { key: 'dates' });
  const result = await ctx.app.api('/relationship/dates');
  const dates = result.data;
  const head = pageHead({
    eyebrow: ctx.t('nav.us'), title: ctx.t('dates.title'),
    lede: 'Birthdays, anniversaries, firsts and the days you both want to remember.',
    actions: [button('Add date', { class: 'btn btn--primary', onclick: () => dateDialog(ctx) }, 'plus')],
  });
  const next = dates.filter((item) => item.next_occurrence);
  const past = dates.filter((item) => !item.next_occurrence);
  return h('div', {},
    head, usTabs(ctx, '/us/dates'),
    next.length || past.length
      ? h('div', { class: 'stack' },
        next.length ? h('section', { class: 'card' }, next.map((item) => dateRow(ctx, item))) : emptyState('No dates coming up', 'Add a day that matters to both of you.'),
        past.length ? h('details', { class: 'card ledger' }, h('summary', {}, `Past dates (${past.length})`), h('div', { class: 'ledger-lines' }, ...past.map((item) => dateRow(ctx, item)))) : null)
      : emptyState('No dates yet', 'Add a birthday, an anniversary or the day you met. It will count down quietly here.'),
    h('p', { class: 'small muted' }, ctx.t('common.privateHousehold')));
}

// ---------- Journal ----------
function moodChip(mood) {
  if (!mood) return null;
  return h('span', { class: `chip chip--mood-${mood}` }, mood);
}

function journalCard(ctx, entry) {
  return h('article', { class: 'card journal-entry journal-entry--photo' },
    h('div', {},
      h('div', { class: 'cluster' },
        h('span', { class: 'chip' }, formatDay(entry.entry_date, { withYear: true })),
        moodChip(entry.mood)),
      h('h2', { class: 'note-card__title' }, entry.title),
      entry.body ? h('p', { class: 'journal-entry__body' }, entry.body) : null,
      h('p', { class: 'small faint' }, `${entry.created_by_name || 'A partner'} · ${formatDateTime(entry.updated_at)}`),
      h('div', { class: 'cluster' },
        h('button', { type: 'button', class: 'btn btn--small btn--ghost', onclick: () => journalDialog(ctx, entry) }, icon('edit', 16), 'Edit'),
        h('button', { type: 'button', class: 'btn btn--small btn--ghost', onclick: () => deleteJournal(ctx, entry) }, icon('trash', 16), 'Delete'))),
    entry.photo ? h('img', { class: 'journal-entry__photo', src: entry.photo, alt: `Photo for ${entry.title}`, loading: 'lazy' }) : null);
}

async function deleteJournal(ctx, entry) {
  await confirmDialog({
    title: 'Delete this journal entry?',
    message: `“${entry.title}” and its photo will be removed for both of you.`,
    confirmLabel: 'Delete entry', danger: true,
    onConfirm: async () => {
      await ctx.app.api(`/relationship/journal/${entry.id}`, { method: 'DELETE' });
      toast('Journal entry deleted.', { tone: 'success' });
      ctx.app.renderRoute();
    },
  });
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the photo.'));
    reader.readAsDataURL(file);
  });
}

function journalDialog(ctx, entry = null) {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const entryDate = h('input', { class: 'input', type: 'date', required: true, value: entry?.entry_date || todayIso() });
  const title = h('input', { class: 'input', type: 'text', required: true, maxlength: 140, value: entry?.title || '', placeholder: 'A slow Sunday' });
  const mood = h('select', { class: 'select' },
    h('option', { value: '' }, 'No mood selected'),
    ...[['great', 'Great'], ['good', 'Good'], ['okay', 'Okay'], ['low', 'Low'], ['rough', 'Rough']].map(([value, label]) => h('option', { value, selected: entry?.mood === value }, label)));
  const body = h('textarea', { class: 'textarea', maxlength: 10000, placeholder: 'What do you want to remember about today?' }, entry?.body || '');
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', 'aria-label': 'Optional photo' });
  const preview = h('img', { class: 'photo-preview', hidden: true, alt: 'Selected photo preview' });
  const removePhoto = entry?.photo ? h('label', { class: 'checkbox-row' }, h('input', { type: 'checkbox' }), h('span', {}, 'Remove the current photo')) : null;
  const photoNote = h('p', { class: 'field__hint' }, 'Optional, up to 1.5 MB. Stored with the entry and visible only to your household.');
  let pendingPhoto; // undefined = unchanged, string = new data URL, '' = remove
  file.addEventListener('change', async () => {
    const selected = file.files?.[0];
    if (!selected) { preview.hidden = true; pendingPhoto = undefined; return; }
    if (selected.size > 1_500_000) {
      errorEl.hidden = false;
      errorEl.textContent = 'That photo is larger than 1.5 MB. Choose a smaller one.';
      file.value = '';
      preview.hidden = true;
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(selected);
      pendingPhoto = dataUrl;
      preview.src = dataUrl;
      preview.hidden = false;
      errorEl.hidden = true;
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message;
    }
  });
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    h('div', { class: 'form__row form__row--two' },
      field('Date', entryDate, { forId: 'journal-date' }),
      field('Mood (optional)', mood, { forId: 'journal-mood' })),
    field('Title', title, { forId: 'journal-title' }),
    field('Entry', body, { forId: 'journal-body' }),
    field('Photo (optional)', file),
    preview,
    removePhoto,
    photoNote,
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      button(entry ? 'Save entry' : 'Add entry', { class: 'btn btn--primary', type: 'submit' }, 'check')));
  const { dialog } = openDialog(entry ? 'Edit journal entry' : 'New journal entry', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    const submit = form.querySelector('button[type="submit"]');
    setBusy(submit, true);
    const payload = {
      entry_date: entryDate.value, title: title.value.trim(), body: body.value,
      mood: mood.value || null,
    };
    if (pendingPhoto !== undefined) payload.photo = pendingPhoto;
    else if (removePhoto?.querySelector('input')?.checked) payload.photo = '';
    try {
      if (entry) await ctx.app.api(`/relationship/journal/${entry.id}`, { method: 'PATCH', body: payload });
      else await ctx.app.api('/relationship/journal', { method: 'POST', body: payload });
      dialog.close();
      toast(entry ? 'Journal entry updated.' : 'Journal entry added.', { tone: 'success' });
      ctx.app.renderRoute();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not save the journal entry.';
      setBusy(submit, false);
    }
  });
}

async function renderJournal(ctx) {
  if (!enabledSet(ctx).has('journal')) return disabledUs(ctx, { key: 'journal' });
  const result = await ctx.app.api('/relationship/journal?limit=50');
  const entries = result.data;
  const head = pageHead({
    eyebrow: ctx.t('nav.us'), title: ctx.t('journal.title'),
    lede: 'A shared notebook for ordinary days, small wins and the things you want to remember later.',
    actions: [button('New entry', { class: 'btn btn--primary', onclick: () => journalDialog(ctx) }, 'plus')],
  });
  const body = entries.length
    ? h('div', { class: 'list-cards' }, ...entries.map((entry) => journalCard(ctx, entry)))
    : emptyState('The first page is blank', 'Write a few lines about today, or add a photo and a mood. It stays between the two of you.');
  return h('div', {}, head, usTabs(ctx, '/us/journal'), body, h('p', { class: 'small muted' }, 'Private to your household. No sharing links, no public profile.'));
}

// ---------- Memories ----------
async function renderMemories(ctx) {
  if (!enabledSet(ctx).has('memories')) return disabledUs(ctx, { key: 'memories' });
  const [memoriesResult, todayResult] = await Promise.all([
    ctx.app.api('/relationship/memories'), ctx.app.api('/relationship/on-this-day'),
  ]);
  const memories = memoriesResult.data;
  const onThisDay = todayResult.data;
  const head = pageHead({
    eyebrow: ctx.t('nav.us'), title: ctx.t('memories.title'),
    lede: 'A timeline of moments worth keeping. On the same day next year, they come back to the dashboard.',
    actions: [button('Add memory', { class: 'btn btn--primary', onclick: () => memoryDialog(ctx) }, 'plus')],
  });
  const todayCard = h('section', { class: 'card card--tint' },
    h('div', { class: 'card__eyebrow' }, `On this day · ${formatDay(onThisDay.date)}`),
    h('h2', { class: 'card__title' }, onThisDay.memories.length ? `${onThisDay.memories.length} ${onThisDay.memories.length === 1 ? 'memory' : 'memories'} from this day` : 'Nothing from this day yet'),
    onThisDay.memories.length
      ? h('div', { class: 'mini-list' }, ...onThisDay.memories.map((memory) => h('div', { class: 'mini-row' },
        h('div', { class: 'mini-row__main' },
          h('p', { class: 'mini-row__title' }, memory.title),
          h('p', { class: 'mini-row__meta' }, `${formatDay(memory.occurred_on, { withYear: true })} · ${memory.years_ago} ${memory.years_ago === 1 ? 'year' : 'years'} ago`)))))
      : h('p', { class: 'card__body' }, 'Add a memory from a past day and it will resurface here when the date comes around.'));
  const timeline = memories.length
    ? h('section', { class: 'card' },
      h('div', { class: 'card__eyebrow' }, 'Memory timeline'),
      h('h2', { class: 'card__title' }, 'Everything you have kept'),
      ...memories.map((memory) => h('article', { class: 'item-row' },
        h('div', { class: 'event-date', 'aria-hidden': 'true' },
          h('span', { class: 'event-date__month' }, memory.occurred_on.slice(5, 7)),
          h('span', { class: 'event-date__day' }, memory.occurred_on.slice(8, 10))),
        h('div', { class: 'item-row__main' },
          h('p', { class: 'item-row__title' }, memory.title),
          h('p', { class: 'item-row__meta' }, `${formatDay(memory.occurred_on, { withYear: true })} · ${memory.created_by_name || 'A partner'}`),
          memory.body ? h('p', { class: 'journal-entry__body' }, memory.body) : null),
        h('div', { class: 'cluster' },
          h('button', { type: 'button', class: 'icon-btn icon-btn--ghost', 'aria-label': `Edit ${memory.title}`, onclick: () => memoryDialog(ctx, memory) }, icon('edit', 18)),
          h('button', { type: 'button', class: 'icon-btn icon-btn--ghost', 'aria-label': `Delete ${memory.title}`, onclick: () => deleteMemory(ctx, memory) }, icon('trash', 18))))))
    : emptyState('No memories yet', 'Keep a moment from a trip, a quiet evening or a ridiculous inside joke. The timeline is yours.');
  return h('div', {}, head, usTabs(ctx, '/us/memories'), h('div', { class: 'stack' }, todayCard, timeline));
}

async function deleteMemory(ctx, memory) {
  await confirmDialog({
    title: 'Delete this memory?',
    message: `“${memory.title}” will be removed from your timeline.`,
    confirmLabel: 'Delete memory', danger: true,
    onConfirm: async () => {
      await ctx.app.api(`/relationship/memories/${memory.id}`, { method: 'DELETE' });
      toast('Memory deleted.', { tone: 'success' });
      ctx.app.renderRoute();
    },
  });
}

function memoryDialog(ctx, memory = null) {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const title = h('input', { class: 'input', type: 'text', required: true, maxlength: 140, value: memory?.title || '', placeholder: 'The weekend by the lake' });
  const occurredOn = h('input', { class: 'input', type: 'date', required: true, value: memory?.occurred_on || todayIso() });
  const body = h('textarea', { class: 'textarea', maxlength: 10000, placeholder: 'What happened, how it felt, what you want to remember…' }, memory?.body || '');
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    field('Memory', title, { forId: 'memory-title' }),
    field('When was it?', occurredOn, { forId: 'memory-date' }),
    field('Story (optional)', body, { forId: 'memory-body' }),
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      button(memory ? 'Save memory' : 'Add memory', { class: 'btn btn--primary', type: 'submit' }, 'check')));
  const { dialog } = openDialog(memory ? 'Edit memory' : 'Add a memory', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    const submit = form.querySelector('button[type="submit"]');
    setBusy(submit, true);
    const payload = { title: title.value.trim(), occurred_on: occurredOn.value, body: body.value };
    try {
      if (memory) await ctx.app.api(`/relationship/memories/${memory.id}`, { method: 'PATCH', body: payload });
      else await ctx.app.api('/relationship/memories', { method: 'POST', body: payload });
      dialog.close();
      toast(memory ? 'Memory saved.' : 'Memory added.', { tone: 'success' });
      ctx.app.renderRoute();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not save the memory.';
      setBusy(submit, false);
    }
  });
}

// ---------- Ideas ----------
async function voteIdea(ctx, idea, vote) {
  const nextVote = idea.my_vote === vote ? 0 : vote;
  try {
    await ctx.app.api(`/relationship/ideas/${idea.id}/vote`, { method: 'POST', body: { vote: nextVote } });
    ctx.app.renderRoute();
  } catch (error) {
    toast(error.message || 'Could not save the vote.', { tone: 'danger' });
  }
}

function ideaCard(ctx, idea) {
  return h('article', { class: 'card idea-row' },
    h('div', { class: 'spread' },
      h('div', {},
        h('div', { class: 'cluster' },
          h('span', { class: 'chip' }, idea.status === 'open' ? 'Open' : idea.status === 'done' ? 'Done' : 'Archived'),
          h('span', { class: 'small faint' }, `Suggested by ${idea.proposed_by_name || 'a partner'}`)),
        h('h2', { class: 'note-card__title' }, idea.title),
        idea.notes ? h('p', { class: 'card__body' }, idea.notes) : null),
      h('div', { class: 'idea-row__vote' },
        h('button', { type: 'button', class: 'vote-btn', 'aria-label': `Vote for ${idea.title}`, 'aria-pressed': idea.my_vote === 1 ? 'true' : 'false', onclick: () => voteIdea(ctx, idea, 1) }, icon('thumbUp', 18)),
        h('span', { class: 'vote-score', 'aria-label': `${idea.score} votes` }, String(idea.score)),
        h('button', { type: 'button', class: 'vote-btn', 'aria-label': `Vote against ${idea.title}`, 'aria-pressed': idea.my_vote === -1 ? 'true' : 'false', onclick: () => voteIdea(ctx, idea, -1) }, icon('thumbDown', 18)))),
    h('div', { class: 'cluster' },
      idea.status === 'open'
        ? h('button', { type: 'button', class: 'btn btn--small', onclick: () => setIdeaStatus(ctx, idea, 'done') }, icon('check', 16), 'Mark done')
        : idea.status === 'done' ? h('button', { type: 'button', class: 'btn btn--small', onclick: () => setIdeaStatus(ctx, idea, 'open') }, 'Reopen') : null,
      h('button', { type: 'button', class: 'btn btn--small btn--ghost', onclick: () => ideaDialog(ctx, idea) }, icon('edit', 16), 'Edit'),
      h('button', { type: 'button', class: 'btn btn--small btn--ghost', onclick: () => deleteIdea(ctx, idea) }, icon('trash', 16), 'Delete')));
}

async function setIdeaStatus(ctx, idea, status) {
  try {
    await ctx.app.api(`/relationship/ideas/${idea.id}`, { method: 'PATCH', body: { status } });
    toast(status === 'done' ? 'Idea marked done.' : 'Idea reopened.', { tone: 'success' });
    ctx.app.renderRoute();
  } catch (error) {
    toast(error.message || 'Could not update the idea.', { tone: 'danger' });
  }
}

async function deleteIdea(ctx, idea) {
  await confirmDialog({
    title: 'Delete this idea?',
    message: `“${idea.title}” and its votes will be removed.`,
    confirmLabel: 'Delete idea', danger: true,
    onConfirm: async () => {
      await ctx.app.api(`/relationship/ideas/${idea.id}`, { method: 'DELETE' });
      toast('Idea deleted.', { tone: 'success' });
      ctx.app.renderRoute();
    },
  });
}

function ideaDialog(ctx, idea = null) {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const title = h('input', { class: 'input', type: 'text', required: true, maxlength: 140, value: idea?.title || '', placeholder: 'A day trip to the coast' });
  const notes = h('textarea', { class: 'textarea', maxlength: 2000, placeholder: 'Any details, links or a rough plan…' }, idea?.notes || '');
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    field('Idea', title, { forId: 'idea-title' }),
    field('Notes (optional)', notes, { forId: 'idea-notes' }),
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      button(idea ? 'Save idea' : 'Add idea', { class: 'btn btn--primary', type: 'submit' }, 'check')));
  const { dialog } = openDialog(idea ? 'Edit idea' : 'Add something to do together', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    const submit = form.querySelector('button[type="submit"]');
    setBusy(submit, true);
    const body = { title: title.value.trim(), notes: notes.value.trim() || null };
    try {
      if (idea) await ctx.app.api(`/relationship/ideas/${idea.id}`, { method: 'PATCH', body });
      else await ctx.app.api('/relationship/ideas', { method: 'POST', body });
      dialog.close();
      toast(idea ? 'Idea saved.' : 'Idea added.', { tone: 'success' });
      ctx.app.renderRoute();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not save the idea.';
      setBusy(submit, false);
    }
  });
}

async function renderIdeas(ctx) {
  if (!enabledSet(ctx).has('ideas')) return disabledUs(ctx, { key: 'ideas' });
  const result = await ctx.app.api('/relationship/ideas');
  const ideas = result.data;
  const head = pageHead({
    eyebrow: ctx.t('nav.us'), title: ctx.t('ideas.title'),
    lede: 'A shared list of things you might actually do. Each of you gets one vote; nothing is decided by one person alone.',
    actions: [button('Add idea', { class: 'btn btn--primary', onclick: () => ideaDialog(ctx) }, 'plus')],
  });
  const body = ideas.length
    ? h('div', { class: 'list-cards' }, ...ideas.map((idea) => ideaCard(ctx, idea)))
    : emptyState('No ideas yet', 'Add a walk, a film, a weekend away or a ridiculous restaurant theme. Vote on what sounds good.');
  return h('div', {}, head, usTabs(ctx, '/us/ideas'), body);
}

// ---------- Goals ----------
function goalCard(ctx, goal) {
  return h('article', { class: 'card' },
    h('div', { class: 'spread' },
      h('div', {},
        h('div', { class: 'cluster' },
          h('span', { class: 'chip' }, goal.status === 'done' ? 'Done' : goal.status === 'open' ? 'Open' : 'Archived')),
        h('h2', { class: 'note-card__title' }, goal.title),
        h('p', { class: 'card__body' }, `${goal.current_count} of ${goal.target_count} ${goal.unit}`)),
      h('div', { class: 'cluster' },
        goal.status === 'open' ? h('button', { type: 'button', class: 'btn btn--small btn--primary', onclick: () => progressGoal(ctx, goal, 1) }, icon('plus', 16), 'Add one') : null,
        h('button', { type: 'button', class: 'btn btn--small btn--ghost', onclick: () => goalDialog(ctx, goal) }, icon('edit', 16), 'Edit'),
        h('button', { type: 'button', class: 'btn btn--small btn--ghost', onclick: () => archiveGoal(ctx, goal) }, 'Archive'))),
    h('div', { class: 'progress-row' },
      h('div', { class: 'progress-row__bar' }, h('span', {}, 'Progress'), h('span', {}, `${goal.progress_percent}%`)),
      h('progress', { class: goal.status === 'done' ? 'moss' : '', value: goal.progress_percent, max: '100', 'aria-label': `${goal.title}: ${goal.progress_percent}%` })));
}

async function progressGoal(ctx, goal, delta) {
  try {
    await ctx.app.api(`/relationship/goals/${goal.id}/progress`, { method: 'POST', body: { delta } });
    toast('Progress updated.', { tone: 'success' });
    ctx.app.renderRoute();
  } catch (error) {
    toast(error.message || 'Could not update progress.', { tone: 'danger' });
  }
}

async function archiveGoal(ctx, goal) {
  await confirmDialog({
    title: 'Archive this goal?',
    message: `“${goal.title}” will be removed from your open goals.`,
    confirmLabel: 'Archive goal', danger: true,
    onConfirm: async () => {
      await ctx.app.api(`/relationship/goals/${goal.id}`, { method: 'DELETE' });
      toast('Goal archived.', { tone: 'success' });
      ctx.app.renderRoute();
    },
  });
}

function goalDialog(ctx, goal = null) {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const title = h('input', { class: 'input', type: 'text', required: true, maxlength: 140, value: goal?.title || '', placeholder: 'Weekend trip fund' });
  const target = h('input', { class: 'input', type: 'number', required: true, min: '1', max: '1000000', step: '1', value: goal?.target_count ?? 10 });
  const unit = h('input', { class: 'input', type: 'text', required: true, maxlength: 40, value: goal?.unit || 'times', placeholder: 'times' });
  const current = h('input', { class: 'input', type: 'number', min: '0', max: '1000000', step: '1', value: goal?.current_count ?? 0 });
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    field('Goal', title, { forId: 'goal-title' }),
    h('div', { class: 'form__row form__row--three' },
      field('Target', target, { forId: 'goal-target' }),
      field('Unit', unit, { hint: 'times, films, walks, euros…', forId: 'goal-unit' }),
      field('Current', current, { forId: 'goal-current' })),
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      button(goal ? 'Save goal' : 'Add goal', { class: 'btn btn--primary', type: 'submit' }, 'check')));
  const { dialog } = openDialog(goal ? 'Edit shared goal' : 'Add a shared goal', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    const submit = form.querySelector('button[type="submit"]');
    setBusy(submit, true);
    const body = { title: title.value.trim(), target_count: Number(target.value), current_count: Number(current.value), unit: unit.value.trim() };
    try {
      if (goal) await ctx.app.api(`/relationship/goals/${goal.id}`, { method: 'PATCH', body });
      else {
        const created = await ctx.app.api('/relationship/goals', { method: 'POST', body: { title: body.title, target_count: body.target_count, unit: body.unit } });
        if (body.current_count > 0) await ctx.app.api(`/relationship/goals/${created.data.id}/progress`, { method: 'POST', body: { current_count: body.current_count } });
      }
      dialog.close();
      toast(goal ? 'Goal saved.' : 'Goal added.', { tone: 'success' });
      ctx.app.renderRoute();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not save the goal.';
      setBusy(submit, false);
    }
  });
}

async function renderGoals(ctx) {
  if (!enabledSet(ctx).has('goals')) return disabledUs(ctx, { key: 'goals' });
  const result = await ctx.app.api('/relationship/goals');
  const goals = result.data;
  const head = pageHead({
    eyebrow: ctx.t('nav.us'), title: ctx.t('goals.title'),
    lede: 'Small shared targets, with progress you can both see and update.',
    actions: [button('Add goal', { class: 'btn btn--primary', onclick: () => goalDialog(ctx) }, 'plus')],
  });
  const body = goals.length
    ? h('div', { class: 'list-cards' }, ...goals.map((goal) => goalCard(ctx, goal)))
    : emptyState('No shared goals yet', 'A trip fund, a reading streak, a cooking challenge: choose something small and keep score together.');
  return h('div', {}, head, usTabs(ctx, '/us/goals'), body);
}

// ---------- Weekly check-in ----------
async function renderCheckin(ctx) {
  if (!enabledSet(ctx).has('checkins')) {
    return h('div', {},
      pageHead({ eyebrow: ctx.t('nav.us'), title: ctx.t('checkin.title'), lede: 'Off by default. Turn it on only if a weekly pause sounds useful.' }),
      usTabs(ctx, '/us/checkin'),
      emptyState('Weekly check-in is off', 'It is optional and stays out of the way until you switch it on in Settings.', h('a', { class: 'btn btn--primary', href: '/settings' }, 'Open settings')));
  }
  const [checkinsResult, dashboardResult] = await Promise.all([
    ctx.app.api('/relationship/checkins'), ctx.app.api('/dashboard'),
  ]);
  const checkins = checkinsResult.data;
  const weekStart = dashboardResult.data.week_start;
  const current = checkins.find((entry) => entry.week_start === weekStart) || null;
  const head = pageHead({
    eyebrow: ctx.t('nav.us'), title: ctx.t('checkin.title'),
    lede: 'One short note a week: what felt good, what was hard, what needs room next week.',
  });
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const note = h('textarea', { class: 'textarea', maxlength: 4000, required: true, placeholder: 'This week felt…' }, current?.note || '');
  const submit = button(current ? 'Update check-in' : 'Save check-in', { class: 'btn btn--primary', type: 'submit' }, 'check');
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    field(`Week of ${formatDay(weekStart, { withYear: true })}`, note, { forId: 'checkin-note' }),
    h('div', { class: 'spread' }, h('span', { class: 'small muted' }, current ? `Last saved ${formatDateTime(current.updated_at)}` : 'Not saved yet this week.'), submit));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    setBusy(submit, true);
    try {
      await ctx.app.api('/relationship/checkins', { method: 'POST', body: { note: note.value } });
      toast('Check-in saved.', { tone: 'success' });
      ctx.app.renderRoute();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not save the check-in.';
      setBusy(submit, false);
    }
  });
  const past = checkins.filter((entry) => entry.week_start !== weekStart);
  return h('div', {},
    head, usTabs(ctx, '/us/checkin'),
    h('section', { class: 'card' }, form),
    past.length ? h('section', { class: 'card' },
      h('div', { class: 'card__eyebrow' }, 'Past weeks'),
      h('div', { class: 'mini-list' }, ...past.map((entry) => h('div', { class: 'mini-row' },
        h('div', { class: 'mini-row__main' },
          h('p', { class: 'mini-row__title' }, `Week of ${formatDay(entry.week_start, { withYear: true })}`),
          h('p', { class: 'mini-row__meta' }, entry.note)))))) : null,
    h('p', { class: 'small muted' }, 'Weekly check-in is off by default and can be switched off again in Settings.'));
}

export async function renderUsView(ctx) {
  const path = ctx.path;
  if (path === '/us' || path === '/us/') return renderUsIndex(ctx);
  if (path === '/us/dates') return renderDates(ctx);
  if (path === '/us/journal') return renderJournal(ctx);
  if (path === '/us/memories') return renderMemories(ctx);
  if (path === '/us/ideas') return renderIdeas(ctx);
  if (path === '/us/goals') return renderGoals(ctx);
  if (path === '/us/checkin') return renderCheckin(ctx);
  return h('div', {}, pageHead({ eyebrow: ctx.t('nav.us'), title: ctx.t('us.title') }), emptyState('Not here', 'That page is not part of your relationship space.', h('a', { class: 'btn', href: '/us' }, 'Back to Us')));
}
