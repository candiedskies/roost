/** Shared household calendar view. */
import {
  h, pageHead, field, button, openDialog, setBusy, toast, formatDay, formatDateTime, monthShort, dayNumber,
  emptyState, icon, confirmDialog,
} from '/ui.js';

function eventRow(event, ctx) {
  const date = new Date(event.starts_at);
  const day = event.all_day ? event.starts_at : new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const past = new Date(event.ends_at || event.starts_at).getTime() + (event.all_day ? 86400000 : 0) < Date.now();
  return h('article', { class: 'item-row' },
    h('div', { class: 'event-date', 'aria-hidden': 'true' },
      h('span', { class: 'event-date__month' }, monthShort(day)),
      h('span', { class: 'event-date__day' }, dayNumber(day))),
    h('div', { class: 'item-row__main' },
      h('div', { class: 'cluster' },
        h('p', { class: 'item-row__title' }, event.title),
        past ? h('span', { class: 'chip' }, 'Past') : null),
      h('p', { class: 'item-row__meta' }, event.all_day ? `${formatDay(event.starts_at, { withYear: true })} · all day` : `${formatDateTime(event.starts_at)}${event.ends_at ? ` – ${formatDateTime(event.ends_at)}` : ''}`),
      event.notes ? h('p', { class: 'item-row__meta break' }, event.notes) : null,
      h('p', { class: 'small faint' }, `Added by ${event.created_by_name || 'a member'}`)),
    h('div', { class: 'cluster' },
      h('button', { type: 'button', class: 'icon-btn icon-btn--ghost', 'aria-label': `Edit ${event.title}`, onclick: () => eventDialog(ctx, event) }, icon('edit', 18)),
      h('button', { type: 'button', class: 'icon-btn icon-btn--ghost', 'aria-label': `Delete ${event.title}`, onclick: () => deleteEvent(ctx, event) }, icon('trash', 18))));
}

async function deleteEvent(ctx, event) {
  await confirmDialog({
    title: 'Delete this event?',
    message: `“${event.title}” will be removed from the shared calendar.`,
    confirmLabel: 'Delete event',
    danger: true,
    onConfirm: async () => {
      await ctx.app.api(`/calendar/${event.id}`, { method: 'DELETE' });
      toast('Event deleted.', { tone: 'success' });
      ctx.app.renderRoute();
    },
  });
}

function switchDateInput(input, allDay, currentValue) {
  const datePart = (currentValue || '').slice(0, 10);
  if (allDay) {
    input.type = 'date';
    input.value = datePart;
  } else {
    input.type = 'datetime-local';
    input.value = datePart ? `${datePart}T09:00` : '';
  }
}

function eventDialog(ctx, event = null) {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const title = h('input', { class: 'input', type: 'text', required: true, maxlength: 140, value: event?.title || '', placeholder: 'Dinner with Sam' });
  const allDay = h('input', { type: 'checkbox', checked: event ? event.all_day : false });
  const starts = h('input', { class: 'input', type: event?.all_day ? 'date' : 'datetime-local', required: true });
  const ends = h('input', { class: 'input', type: event?.all_day ? 'date' : 'datetime-local' });
  switchDateInput(starts, Boolean(event?.all_day), event?.starts_at || new Date().toISOString().slice(0, 16));
  if (event?.ends_at) switchDateInput(ends, Boolean(event.all_day), event.ends_at);
  if (event && !event.all_day) {
    const localTime = value => {
      const date = new Date(value);
      return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    };
    starts.value = localTime(event.starts_at);
    if (event.ends_at) ends.value = localTime(event.ends_at);
  }
  allDay.addEventListener('change', () => {
    switchDateInput(starts, allDay.checked, starts.value);
    switchDateInput(ends, allDay.checked, ends.value);
  });
  const notes = h('textarea', { class: 'textarea', maxlength: 2000, placeholder: 'Anything the house should know…' }, event?.notes || '');
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    field('Event', title, { forId: 'event-title' }),
    h('label', { class: 'checkbox-row' }, allDay, h('span', {}, 'All day')),
    h('div', { class: 'form__row form__row--two' },
      field('Starts', starts, { forId: 'event-start' }),
      field('Ends (optional)', ends, { forId: 'event-end' })),
    field('Notes (optional)', notes, { forId: 'event-notes' }),
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      button(event ? 'Save event' : 'Add event', { class: 'btn btn--primary', type: 'submit' }, 'check')));
  const { dialog } = openDialog(event ? 'Edit event' : 'Add a calendar event', form);
  form.addEventListener('submit', async (en) => {
    en.preventDefault();
    errorEl.hidden = true;
    const submit = form.querySelector('button[type="submit"]');
    setBusy(submit, true);
    const body = {
      title: title.value.trim(), all_day: allDay.checked,
      starts_at: !allDay.checked && starts.value ? new Date(starts.value).toISOString() : starts.value,
      ends_at: !allDay.checked && ends.value ? new Date(ends.value).toISOString() : ends.value || null,
      notes: notes.value.trim() || null,
    };
    try {
      if (event) await ctx.app.api(`/calendar/${event.id}`, { method: 'PATCH', body });
      else await ctx.app.api('/calendar', { method: 'POST', body });
      dialog.close();
      toast(event ? 'Event updated.' : 'Event added.', { tone: 'success' });
      ctx.app.renderRoute();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not save the event.';
      setBusy(submit, false);
    }
  });
}

export async function renderCalendarView(ctx) {
  const { app, t } = ctx;
  const result = await app.api('/calendar');
  const events = result.data;
  const now = Date.now();
  const upcoming = events.filter((event) => new Date(event.ends_at || event.starts_at).getTime() >= now - 86400000);
  const earlier = events.filter((event) => new Date(event.ends_at || event.starts_at).getTime() < now - 86400000);
  const head = pageHead({
    eyebrow: t('nav.calendar'),
    title: t('calendar.title'),
    lede: 'Appointments, dinners, trips and the things everyone needs to remember.',
    actions: [button('Add event', { class: 'btn btn--primary', onclick: () => eventDialog(ctx) }, 'plus')],
  });
  const body = h('div', { class: 'stack' },
    h('section', { class: 'card' },
      h('div', { class: 'card__eyebrow' }, 'Coming up'),
      h('h2', { class: 'card__title' }, upcoming.length ? `${upcoming.length} ${upcoming.length === 1 ? 'event' : 'events'}` : 'Nothing coming up'),
      upcoming.length ? upcoming.map((event) => eventRow(event, ctx)) : emptyState('A clear calendar', 'Add a reminder, a shared plan or a night you do not want to forget.')),
    earlier.length
      ? h('details', { class: 'card ledger', open: false },
        h('summary', {}, `Earlier events (${earlier.length})`),
        h('div', { class: 'ledger-lines' }, ...earlier.map((event) => eventRow(event, ctx))))
      : null);
  return h('div', {}, head, body);
}
