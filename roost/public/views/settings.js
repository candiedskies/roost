/** Settings: household, members, invites, weekly check-in, language, export and deletion. */
import {
  h, pageHead, field, button, openDialog, setBusy, toast, formatDay, avatar, icon, confirmDialog, emptyState,
} from '/ui.js';
import { LOCALE_NAMES, SUPPORTED_LOCALES, setLocale, getLocale } from '/i18n.js';

function copyText(text) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  return new Promise((resolve, reject) => {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try { document.execCommand('copy'); resolve(); } catch (error) { reject(error); } finally { area.remove(); }
  });
}

function inviteDialog(ctx) {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const resultHost = h('div', { class: 'stack' });
  const create = button('Create invite link', { class: 'btn btn--primary', type: 'submit' }, 'link');
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    h('p', { class: 'muted' }, 'An invite link works once and expires after seven days. Send it to one person; they choose their own username and password.'),
    resultHost,
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Close'),
      create));
  const { dialog } = openDialog('Invite someone', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    setBusy(create, true);
    try {
      const result = await ctx.app.api('/household/invites', { method: 'POST', body: {} });
      const url = `${location.origin}${result.data.path}`;
      const code = h('code', {}, url);
      resultHost.replaceChildren(
        h('div', { class: 'invite-box' },
          code,
          h('button', { type: 'button', class: 'btn btn--small', onclick: async () => {
            try { await copyText(url); toast('Invite link copied.', { tone: 'success' }); }
            catch { toast('Could not copy automatically. Select the link and copy it.', { tone: 'danger' }); }
          } }, icon('copy', 16), 'Copy link')),
        h('p', { class: 'small muted' }, `Expires ${formatDay(result.data.expires_at.slice(0, 10), { withYear: true })}. Works once.`));
      create.hidden = true;
      toast('Invite link created.', { tone: 'success' });
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not create an invite.';
      setBusy(create, false);
    }
  });
}

async function saveHouseholdName(ctx, input, submit, errorEl) {
  errorEl.hidden = true;
  if (!input.value.trim()) {
    errorEl.hidden = false;
    errorEl.textContent = 'Give the household a name first.';
    return;
  }
  setBusy(submit, true);
  try {
    await ctx.app.api('/household', { method: 'PATCH', body: { name: input.value.trim() } });
    toast('Household name saved.', { tone: 'success' });
    await ctx.app.refreshHousehold();
  } catch (error) {
    errorEl.hidden = false;
    errorEl.textContent = error.message || 'Could not save the name.';
    setBusy(submit, false);
  }
}

async function removeMember(ctx, member) {
  await confirmDialog({
    title: `Remove ${member.display_name}?`,
    message: 'They will lose access immediately. Their past bills, chores and history stay in the household.',
    confirmLabel: 'Remove member', danger: true,
    onConfirm: async () => {
      await ctx.app.api(`/household/members/${member.id}/remove`, { method: 'POST', body: {} });
      toast(`${member.display_name} removed. History is intact.`, { tone: 'success' });
      await ctx.app.refreshHousehold();
    },
  });
}

function deleteHouseholdDialog(ctx) {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const password = h('input', { class: 'input', type: 'password', required: true, autocomplete: 'current-password' });
  const confirm = h('input', { class: 'input', type: 'text', required: true, placeholder: 'DELETE', autocapitalize: 'characters' });
  const submit = button('Delete everything', { class: 'btn btn--danger', type: 'submit' }, 'trash');
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    h('div', { class: 'banner banner--danger' }, icon('alert', 20), h('div', { class: 'banner__body' }, 'This erases every member, bill, chore, note, journal entry and photo in this Roost household. It cannot be undone. Export first if you might want a copy.')),
    field('Your password', password, { forId: 'delete-household-password' }),
    field('Type DELETE to confirm', confirm, { forId: 'delete-household-confirm' }),
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      submit));
  const { dialog } = openDialog('Delete household data', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    if (confirm.value !== 'DELETE') {
      errorEl.hidden = false;
      errorEl.textContent = 'Type DELETE exactly to confirm.';
      return;
    }
    setBusy(submit, true);
    try {
      await ctx.app.api('/household', { method: 'DELETE', body: { password: password.value, confirmation: confirm.value } });
      dialog.close();
      toast('Household data deleted.', { tone: 'success' });
      await ctx.app.reload();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not delete the household.';
      setBusy(submit, false);
    }
  });
}

async function exportHousehold(ctx, buttonEl) {
  setBusy(buttonEl, true);
  try {
    const result = await ctx.app.api('/household/export');
    const blob = new Blob([JSON.stringify(result.data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = h('a', { href: url, download: `roost-household-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Export downloaded.', { tone: 'success' });
  } catch (error) {
    toast(error.message || 'Could not export the household.', { tone: 'danger' });
  } finally {
    setBusy(buttonEl, false);
  }
}

async function leaveHousehold(ctx, buttonEl) {
  setBusy(buttonEl, true);
  try {
    await ctx.app.api('/household/leave', { method: 'POST', body: {} });
    toast('You left the household. Your history stays with the house.', { tone: 'success' });
    await ctx.app.reload();
  } catch (error) {
    toast(error.message || 'Could not leave the household.', { tone: 'danger' });
    setBusy(buttonEl, false);
  }
}

export async function renderSettingsView(ctx) {
  const { app, t } = ctx;
  const result = await app.api('/household');
  const household = result.data;
  ctx.state.household = household;
  ctx.state.members = household.members || [];
  const canAdmin = Boolean(household.admin_surfaces);
  const members = household.members || [];
  const head = pageHead({
    eyebrow: t('nav.settings'),
    title: t('settings.title'),
    lede: t('settings.lede'),
  });

  // Household name
  const nameError = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const nameInput = h('input', { class: 'input', type: 'text', maxlength: 80, value: household.name, disabled: !canAdmin });
  const nameSubmit = button('Save name', { class: 'btn btn--primary', type: 'submit', disabled: !canAdmin }, 'check');
  const nameForm = h('form', { class: 'form', novalidate: true },
    nameError,
    field(t('settings.householdName'), nameInput, { forId: 'settings-name', hint: canAdmin ? null : 'Only an administrator can rename the household in this mode.' }),
    h('div', { class: 'cluster' }, nameSubmit));
  nameForm.addEventListener('submit', (event) => { event.preventDefault(); saveHouseholdName(ctx, nameInput, nameSubmit, nameError); });

  // Members
  const memberNodes = members.map((member) => h('div', { class: 'settings-row' },
    h('div', { class: 'cluster' },
      avatar(member.display_name, member.avatar_color, { size: 'large' }),
      h('div', { class: 'settings-row__main' },
        h('p', { class: 'settings-row__title' }, member.display_name, member.id === ctx.state.session.user.id ? h('span', { class: 'chip chip--moss' }, 'you') : null),
        h('p', { class: 'settings-row__meta' }, `${member.role === 'admin' ? 'Administrator' : 'Resident'} · joined ${formatDay(member.joined_at.slice(0, 10), { withYear: true })}`))),
    h('div', { class: 'cluster' },
      member.role === 'admin' ? h('span', { class: 'chip chip--gold' }, 'Admin') : null,
      canAdmin && household.mode.permissions.canRemoveMembers && Number(member.id) !== Number(ctx.state.session.user.id)
        ? h('button', { type: 'button', class: 'btn btn--small btn--ghost', onclick: () => removeMember(ctx, member) }, 'Remove')
        : null)));
  const memberCard = h('section', { class: 'card' },
    h('div', { class: 'spread' },
      h('div', {}, h('p', { class: 'card__eyebrow' }, t('nav.people')), h('h2', { class: 'card__title' }, t('settings.members'))),
      canAdmin && household.can_invite ? button('Invite someone', { class: 'btn btn--primary', onclick: () => inviteDialog(ctx) }, 'plus') : null),
    h('div', { class: 'settings-list' }, ...memberNodes),
    canAdmin && !household.mode.permissions.canRemoveMembers
      ? h('p', { class: 'small muted' }, 'In this mode each person manages their own membership. There is no member list management surface.')
      : null,
    !canAdmin ? h('p', { class: 'small muted' }, 'Only an administrator can invite or remove members in this mode.') : null);

  // Weekly check-in
  const checkError = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const checkToggle = h('input', { type: 'checkbox', checked: household.weekly_checkin_enabled, disabled: !canAdmin });
  checkToggle.addEventListener('change', async () => {
    const next = checkToggle.checked;
    checkError.hidden = true;
    try {
      await app.api('/household/checkins', { method: 'PATCH', body: { enabled: next } });
      toast(next ? 'Weekly check-in turned on.' : 'Weekly check-in turned off.', { tone: 'success' });
      await app.refreshHousehold();
    } catch (error) {
      checkToggle.checked = !next;
      checkError.hidden = false;
      checkError.textContent = error.message || 'Could not change the check-in setting.';
    }
  });
  const checkinCard = h('section', { class: 'card' },
    h('div', { class: 'card__eyebrow' }, t('nav.checkin')),
    h('h2', { class: 'card__title' }, t('settings.weeklyCheckin')),
    h('p', { class: 'card__body' }, t('weeklyCheckin.help')),
    checkError,
    h('label', { class: 'checkbox-row' }, checkToggle, h('span', {}, household.weekly_checkin_enabled ? 'On — a weekly note appears on the home screen' : 'Off by default')),
    !canAdmin ? h('p', { class: 'small muted' }, 'Only an administrator can change this in the current mode.') : null);

  // Language
  const language = h('select', { class: 'select', 'aria-label': t('settings.language') },
    ...SUPPORTED_LOCALES.map((code) => h('option', { value: code, selected: code === getLocale() }, LOCALE_NAMES[code] || code)));
  language.addEventListener('change', async () => {
    try {
      await setLocale(language.value);
      app.renderShell();
      app.renderRoute();
      toast('Language changed.', { tone: 'success' });
    } catch (error) {
      toast(error.message || 'Could not change the language.', { tone: 'danger' });
    }
  });
  const languageCard = h('section', { class: 'card' },
    h('div', { class: 'card__eyebrow' }, 'Language'),
    h('h2', { class: 'card__title' }, t('settings.language')),
    h('p', { class: 'card__body' }, 'The interface, mode labels and navigation follow this language. Each person can choose their own on their device.'),
    h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'settings-language' }, 'Interface language'), language));

  // Mode summary
  const modeCard = h('section', { class: 'card card--ink' },
    h('div', { class: 'card__eyebrow' }, t('settings.mode')),
    h('h2', { class: 'card__title' }, t(household.mode.labelKey)),
    h('p', { class: 'card__body' }, t(household.mode.taglineKey)),
    h('div', { class: 'cluster' },
      household.mode.permissions.hideAdminSurfaces
        ? h('span', { class: 'chip' }, t('settings.adminHidden'))
        : h('span', { class: 'chip' }, t('settings.adminOnly')),
      h('span', { class: 'chip' }, `${members.length} ${t(household.mode.membersWordKey)}`)));

  // Data & privacy
  const exportButton = button(t('settings.export'), { class: 'btn', onclick: () => exportHousehold(ctx, exportButton) }, 'download');
  const leaveButton = button(t('settings.leave'), { class: 'btn btn--ghost', onclick: () => leaveHousehold(ctx, leaveButton) }, 'logout');
  const dataCard = h('section', { class: 'card' },
    h('div', { class: 'card__eyebrow' }, 'Data & privacy'),
    h('h2', { class: 'card__title' }, 'Your household, your records'),
    h('p', { class: 'card__body' }, 'Everything is visible only to members of this household. Export includes all household records except passwords and sessions. Self-host backup and cloud backups stay under your control.'),
    canAdmin ? h('div', { class: 'cluster' }, exportButton) : h('p', { class: 'small muted' }, 'An administrator can export the household data.'),
    h('div', { class: 'settings-row' },
      h('div', { class: 'settings-row__main' },
        h('p', { class: 'settings-row__title' }, t('settings.leave')),
        h('p', { class: 'settings-row__meta' }, 'Your past bills, chores and messages stay with the house. You lose access immediately.')),
      leaveButton),
    canAdmin ? h('div', { class: 'settings-row' },
      h('div', { class: 'settings-row__main' },
        h('p', { class: 'settings-row__title' }, t('settings.delete')),
        h('p', { class: 'settings-row__meta' }, 'Erase every record and start over. Requires your password.')),
      button(t('settings.delete'), { class: 'btn btn--danger', onclick: () => deleteHouseholdDialog(ctx) }, 'trash')) : null);

  const body = h('div', { class: 'stack' },
    h('div', { class: 'dashboard-grid' },
      h('div', { class: 'span-half' }, nameForm, h('div', { class: 'stack' }, modeCard)),
      h('div', { class: 'span-half' }, memberCard),
      h('div', { class: 'span-half' }, checkinCard),
      h('div', { class: 'span-half' }, languageCard),
      h('div', { class: 'span-wide' }, dataCard)));
  return h('div', {}, head, body);
}
