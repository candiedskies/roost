/** Shared household notes view. */
import {
  h, pageHead, field, button, openDialog, setBusy, toast, formatDateTime, emptyState, icon, confirmDialog,
} from '/ui.js';

function noteCard(note, ctx) {
  return h('article', { class: 'card note-card' },
    h('div', { class: 'note-card__head' },
      h('div', {},
        note.title ? h('h2', { class: 'note-card__title' }, note.title) : null,
        h('p', { class: 'small faint' }, `${note.created_by_name || 'A member'} · ${formatDateTime(note.updated_at)}`)),
      h('div', { class: 'cluster' },
        note.pinned ? h('span', { class: 'chip chip--gold' }, 'Pinned') : null,
        h('button', { type: 'button', class: 'icon-btn icon-btn--ghost', 'aria-label': note.pinned ? 'Unpin note' : 'Pin note', onclick: () => togglePin(ctx, note) }, icon('flag', 18)),
        h('button', { type: 'button', class: 'icon-btn icon-btn--ghost', 'aria-label': 'Edit note', onclick: () => noteDialog(ctx, note) }, icon('edit', 18)),
        h('button', { type: 'button', class: 'icon-btn icon-btn--ghost', 'aria-label': 'Delete note', onclick: () => deleteNote(ctx, note) }, icon('trash', 18)))),
    note.body ? h('p', { class: 'note-card__body' }, note.body) : h('p', { class: 'small muted' }, 'No text in this note.'),
    h('div', { class: 'note-card__foot' },
      h('span', {}, note.pinned ? 'Kept at the top' : 'Shared with the household')));
}

async function togglePin(ctx, note) {
  try {
    await ctx.app.api(`/notes/${note.id}`, { method: 'PATCH', body: { pinned: !note.pinned } });
    ctx.app.renderRoute();
  } catch (error) {
    toast(error.message || 'Could not update the note.', { tone: 'danger' });
  }
}

async function deleteNote(ctx, note) {
  await confirmDialog({
    title: 'Delete this note?',
    message: note.title ? `“${note.title}” will be removed for everyone in the house.` : 'This note will be removed for everyone in the house.',
    confirmLabel: 'Delete note',
    danger: true,
    onConfirm: async () => {
      await ctx.app.api(`/notes/${note.id}`, { method: 'DELETE' });
      toast('Note deleted.', { tone: 'success' });
      ctx.app.renderRoute();
    },
  });
}

function noteDialog(ctx, note = null) {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const title = h('input', { class: 'input', type: 'text', maxlength: 140, value: note?.title || '', placeholder: 'Bin day is Tuesday' });
  const body = h('textarea', { class: 'textarea', maxlength: 20000, required: true, placeholder: 'Write the note here…' }, note?.body || '');
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    field('Title (optional)', title, { forId: 'note-title' }),
    field('Note', body, { forId: 'note-body' }),
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      button(note ? 'Save note' : 'Add note', { class: 'btn btn--primary', type: 'submit' }, 'check')));
  const { dialog } = openDialog(note ? 'Edit note' : 'Add a note', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    if (!body.value.trim()) {
      errorEl.hidden = false;
      errorEl.textContent = 'Write something in the note first.';
      return;
    }
    const submit = form.querySelector('button[type="submit"]');
    setBusy(submit, true);
    const payload = { title: title.value.trim() || null, body: body.value };
    try {
      if (note) await ctx.app.api(`/notes/${note.id}`, { method: 'PATCH', body: payload });
      else await ctx.app.api('/notes', { method: 'POST', body: payload });
      dialog.close();
      toast(note ? 'Note updated.' : 'Note added.', { tone: 'success' });
      ctx.app.renderRoute();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not save the note.';
      setBusy(submit, false);
    }
  });
}

export async function renderNotesView(ctx) {
  const { app, t } = ctx;
  const result = await app.api('/notes');
  const notes = result.data;
  const head = pageHead({
    eyebrow: t('nav.notes'),
    title: t('notes.title'),
    lede: 'Shared reminders, door codes, tiny decisions and things worth writing down.',
    actions: [button('Add note', { class: 'btn btn--primary', onclick: () => noteDialog(ctx) }, 'plus')],
  });
  const body = notes.length
    ? h('div', { class: 'list-cards' }, ...notes.map((note) => noteCard(note, ctx)))
    : emptyState('A blank page', 'Add the first note: wifi details, a reminder, or something the house keeps forgetting.');
  return h('div', {}, head, body);
}
