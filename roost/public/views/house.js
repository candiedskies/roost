/** House info page: wifi, landlord, lease end, bin day and house rules. */
import {
  h, pageHead, field, button, openDialog, setBusy, toast, formatDay, icon,
} from '/ui.js';

function infoRow(label, value, iconName) {
  return h('div', { class: 'settings-row' },
    h('div', { class: 'cluster' },
      h('span', { class: 'icon-btn icon-btn--ghost', 'aria-hidden': 'true' }, icon(iconName, 20)),
      h('div', { class: 'settings-row__main' },
        h('p', { class: 'settings-row__title' }, label),
        value ? h('p', { class: 'settings-row__meta break' }, value) : h('p', { class: 'settings-row__meta' }, 'Not added yet'))));
}

function editHouseInfo(ctx, info) {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const fields = {
    wifi_name: h('input', { class: 'input', type: 'text', maxlength: 120, value: info.wifi_name || '', autocomplete: 'off' }),
    wifi_password: h('input', { class: 'input', type: 'text', maxlength: 200, value: info.wifi_password || '', autocomplete: 'off' }),
    landlord_name: h('input', { class: 'input', type: 'text', maxlength: 160, value: info.landlord_name || '' }),
    landlord_contact: h('input', { class: 'input', type: 'text', maxlength: 240, value: info.landlord_contact || '' }),
    lease_end: h('input', { class: 'input', type: 'date', value: info.lease_end || '' }),
    bin_day: h('input', { class: 'input', type: 'text', maxlength: 120, value: info.bin_day || '', placeholder: 'Tuesday · recycling and general waste' }),
    rules: h('textarea', { class: 'textarea', maxlength: 5000, rows: '6', placeholder: 'Quiet after 10, guests, cleaning, bins…' }, info.rules || ''),
  };
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    h('div', { class: 'form__row form__row--two' },
      field('Wifi network', fields.wifi_name, { forId: 'house-wifi-name' }),
      field('Wifi password', fields.wifi_password, { forId: 'house-wifi-password', hint: 'Visible to everyone in this household only.' })),
    h('div', { class: 'form__row form__row--two' },
      field('Landlord or agent', fields.landlord_name, { forId: 'house-landlord' }),
      field('Landlord contact', fields.landlord_contact, { forId: 'house-landlord-contact' })),
    h('div', { class: 'form__row form__row--two' },
      field('Lease ends', fields.lease_end, { forId: 'house-lease' }),
      field('Bin day', fields.bin_day, { forId: 'house-bin' })),
    field('House rules', fields.rules, { forId: 'house-rules' }),
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      button('Save house info', { class: 'btn btn--primary', type: 'submit' }, 'check')));
  const { dialog } = openDialog('Edit house info', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    const submit = form.querySelector('button[type="submit"]');
    setBusy(submit, true);
    const body = Object.fromEntries(Object.entries(fields).map(([key, input]) => [key, input.value || null]));
    try {
      await ctx.app.api('/house-info', { method: 'PUT', body });
      dialog.close();
      toast('House info saved.', { tone: 'success' });
      ctx.app.renderRoute();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not save the house info.';
      setBusy(submit, false);
    }
  });
}

export async function renderHouseView(ctx) {
  const { app, t } = ctx;
  const result = await app.api('/house-info');
  const info = result.data;
  const canEdit = Boolean(ctx.state.household?.admin_surfaces);
  const head = pageHead({
    eyebrow: t('nav.house'),
    title: t('house.title'),
    lede: t('house.lede'),
    actions: canEdit ? [button('Edit house info', { class: 'btn btn--primary', onclick: () => editHouseInfo(ctx, info) }, 'edit')] : [],
  });
  const body = h('div', { class: 'stack' },
    h('section', { class: 'card' },
      h('div', { class: 'card__eyebrow' }, 'The practical bits'),
      infoRow('Wifi network', info.wifi_name, 'wifi'),
      infoRow('Wifi password', info.wifi_password, 'key'),
      infoRow('Landlord or agent', info.landlord_name, 'users'),
      infoRow('Landlord contact', info.landlord_contact, 'link'),
      infoRow('Lease ends', info.lease_end ? formatDay(info.lease_end, { withYear: true }) : null, 'calendar'),
      infoRow('Bin day', info.bin_day, 'trash')),
    h('section', { class: 'card' },
      h('div', { class: 'card__eyebrow' }, 'House rules'),
      info.rules ? h('p', { class: 'note-card__body' }, info.rules) : h('p', { class: 'card__body' }, 'No house rules written down yet. Add the few that actually matter, so nobody has to guess.')),
    !canEdit ? h('p', { class: 'small muted' }, 'Only an administrator can edit house info in this household.') : null);
  return h('div', {}, head, body);
}
