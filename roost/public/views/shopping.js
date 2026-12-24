/** Shopping list and household supplies. Supplies stay distinct from groceries. */
import {
  h, pageHead, field, button, openDialog, setBusy, toast, emptyState, icon,
} from '/ui.js';

const CATEGORY_LABELS = { groceries: 'Groceries', supplies: 'Household supplies', other: 'Other' };

function shoppingItemRow(item, ctx) {
  return h('article', { class: 'item-row' },
    h('input', {
      class: 'check-toggle', type: 'checkbox', checked: item.checked,
      'aria-label': item.checked ? `Mark ${item.name} as not bought` : `Mark ${item.name} as bought`,
      onchange: async (event) => {
        const checked = event.target.checked;
        try {
          await ctx.app.api(`/shopping/${item.id}`, { method: 'PATCH', body: { checked } });
          ctx.app.renderRoute();
        } catch (error) {
          event.target.checked = !checked;
          toast(error.message || 'Could not update the item.', { tone: 'danger' });
        }
      },
    }),
    h('div', { class: 'item-row__main' },
      h('p', { class: ['item-row__title', item.checked ? 'item-row__title--done' : ''] }, item.name),
      item.quantity ? h('p', { class: 'item-row__meta' }, item.quantity) : null),
    h('span', { class: 'chip' }, CATEGORY_LABELS[item.category] || item.category),
    h('button', { type: 'button', class: 'icon-btn icon-btn--ghost', 'aria-label': `Remove ${item.name}`, onclick: () => removeItem(ctx, item) }, icon('trash', 18)));
}

async function removeItem(ctx, item) {
  try {
    await ctx.app.api(`/shopping/${item.id}`, { method: 'DELETE' });
    toast('Item removed.', { tone: 'success' });
    ctx.app.renderRoute();
  } catch (error) {
    toast(error.message || 'Could not remove the item.', { tone: 'danger' });
  }
}

function addShoppingDialog(ctx, defaultCategory = 'groceries') {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const name = h('input', { class: 'input', type: 'text', required: true, maxlength: 160, placeholder: 'Oat milk' });
  const quantity = h('input', { class: 'input', type: 'text', maxlength: 80, placeholder: '2 cartons' });
  const category = h('select', { class: 'select' },
    ...Object.entries(CATEGORY_LABELS).map(([value, label]) => h('option', { value, selected: value === defaultCategory }, label)));
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    field('What do you need?', name, { forId: 'shop-name' }),
    h('div', { class: 'form__row form__row--two' },
      field('Quantity (optional)', quantity, { forId: 'shop-qty' }),
      field('List', category, { forId: 'shop-category' })),
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      button('Add to list', { class: 'btn btn--primary', type: 'submit' }, 'plus')));
  const { dialog } = openDialog('Add to the shopping list', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    const submit = form.querySelector('button[type="submit"]');
    setBusy(submit, true);
    try {
      await ctx.app.api('/shopping', { method: 'POST', body: {
        name: name.value.trim(), quantity: quantity.value.trim() || null, category: category.value,
      } });
      dialog.close();
      toast('Added to the shopping list.', { tone: 'success' });
      ctx.app.renderRoute();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not add the item.';
      setBusy(submit, false);
    }
  });
}

async function clearChecked(ctx) {
  try {
    const result = await ctx.app.api('/shopping/clear-checked', { method: 'POST', body: {} });
    toast(`Cleared ${result.data.removed} bought ${result.data.removed === 1 ? 'item' : 'items'}.`, { tone: 'success' });
    ctx.app.renderRoute();
  } catch (error) {
    toast(error.message || 'Could not clear bought items.', { tone: 'danger' });
  }
}

export async function renderShoppingView(ctx) {
  const { app, t } = ctx;
  const result = await app.api('/shopping?include_checked=1');
  const items = result.data;
  const open = items.filter((item) => !item.checked);
  const checked = items.filter((item) => item.checked);
  const groups = ['groceries', 'supplies', 'other'].map((category) => ({
    category, items: open.filter((item) => item.category === category),
  })).filter((group) => group.items.length);
  const head = pageHead({
    eyebrow: t('nav.shopping'),
    title: t('shopping.title'),
    lede: 'Groceries, household supplies and everything in between, shared by everyone in the house.',
    actions: [
      button('Add item', { class: 'btn btn--primary', onclick: () => addShoppingDialog(ctx) }, 'plus'),
      checked.length ? button('Clear bought', { class: 'btn', onclick: () => clearChecked(ctx) }, 'trash') : null,
    ].filter(Boolean),
  });
  let list;
  if (!open.length && !checked.length) {
    list = emptyState('The list is empty', 'Add the first thing you need. Everyone in the house will see it immediately.');
  } else {
    list = h('div', { class: 'stack' },
      groups.length
        ? groups.map((group) => h('section', { class: 'card' },
          h('div', { class: 'spread' },
            h('div', {},
              h('p', { class: 'card__eyebrow' }, CATEGORY_LABELS[group.category]),
              h('h2', { class: 'card__title' }, `${group.items.length} open`)),
            group.category === 'supplies' ? h('a', { class: 'btn btn--small', href: '/supplies' }, 'Open supplies') : null),
          h('div', { style: null }, ...group.items.map((item) => shoppingItemRow(item, ctx)))))
        : h('div', { class: 'card' }, h('p', { class: 'card__body' }, 'Everything open is bought. Give yourself a minute before adding more.')),
      checked.length
        ? h('details', { class: 'card ledger' },
          h('summary', {}, `Bought (${checked.length})`),
          h('div', { class: 'ledger-lines' }, ...checked.map((item) => shoppingItemRow(item, ctx))))
        : null);
  }
  return h('div', {}, head, list, h('p', { class: 'small muted' }, 'Household supplies live in their own list and jump onto this one with a single tap. Groceries and supplies are never mixed up.'));
}

function supplyRow(supply, ctx) {
  return h('article', { class: 'item-row' },
    h('div', { class: 'item-row__main' },
      h('p', { class: 'item-row__title' }, supply.name),
      h('div', { class: 'cluster' },
        supply.quantity ? h('span', { class: 'chip' }, `On hand: ${supply.quantity}`) : null,
        supply.par_level ? h('span', { class: 'chip' }, `Keep at least: ${supply.par_level}`) : null,
        supply.on_shopping_list ? h('span', { class: 'chip chip--moss' }, 'On shopping list') : null),
      supply.notes ? h('p', { class: 'item-row__meta' }, supply.notes) : null),
    h('div', { class: 'chore-row__actions' },
      h('button', {
        type: 'button', class: 'btn btn--small btn--primary', disabled: supply.on_shopping_list,
        onclick: () => sendToShopping(ctx, supply),
      }, icon('cart', 16), supply.on_shopping_list ? 'Already on list' : 'Add to shopping'),
      h('button', { type: 'button', class: 'btn btn--small btn--ghost', onclick: () => supplyDialog(ctx, supply) }, icon('edit', 16), 'Edit'),
      h('button', { type: 'button', class: 'btn btn--small btn--ghost', onclick: () => deleteSupply(ctx, supply) }, 'Delete')));
}

async function sendToShopping(ctx, supply) {
  try {
    const result = await ctx.app.api(`/supplies/${supply.id}/to-shopping`, { method: 'POST', body: {} });
    toast(result.data.already_on_list ? 'Already on the shopping list.' : 'Added to the shopping list.', { tone: 'success' });
    ctx.app.renderRoute();
  } catch (error) {
    toast(error.message || 'Could not add the supply to shopping.', { tone: 'danger' });
  }
}

async function deleteSupply(ctx, supply) {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    h('p', { class: 'muted' }, `Remove “${supply.name}” from household supplies? Shopping list items already added stay as they are.`),
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Keep it'),
      button('Remove supply', { class: 'btn btn--danger', type: 'submit' }, 'trash')));
  const { dialog } = openDialog('Remove a supply', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    setBusy(submit, true);
    try {
      await ctx.app.api(`/supplies/${supply.id}`, { method: 'DELETE' });
      dialog.close();
      toast('Supply removed.', { tone: 'success' });
      ctx.app.renderRoute();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not remove the supply.';
      setBusy(submit, false);
    }
  });
}

function supplyDialog(ctx, supply = null) {
  const errorEl = h('div', { class: 'banner banner--danger', role: 'alert', hidden: true });
  const name = h('input', { class: 'input', type: 'text', required: true, maxlength: 160, value: supply?.name || '', placeholder: 'Toilet paper' });
  const quantity = h('input', { class: 'input', type: 'text', maxlength: 80, value: supply?.quantity || '', placeholder: '4 rolls' });
  const par = h('input', { class: 'input', type: 'text', maxlength: 80, value: supply?.par_level || '', placeholder: '6 rolls' });
  const notes = h('textarea', { class: 'textarea', maxlength: 500, placeholder: 'Brand, size, where it lives…' }, supply?.notes || '');
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    field('Supply', name, { forId: 'supply-name' }),
    h('div', { class: 'form__row form__row--two' },
      field('On hand (optional)', quantity, { hint: 'A short display text, like “4 rolls” or “1 bottle”.', forId: 'supply-qty' }),
      field('Keep at least (optional)', par, { hint: 'The level that nudges you to add it to shopping.', forId: 'supply-par' })),
    field('Note (optional)', notes, { forId: 'supply-notes' }),
    h('div', { class: 'dialog__actions' },
      h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
      button(supply ? 'Save supply' : 'Add supply', { class: 'btn btn--primary', type: 'submit' }, 'check')));
  const { dialog } = openDialog(supply ? 'Edit supply' : 'Add a household supply', form);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    const submit = form.querySelector('button[type="submit"]');
    setBusy(submit, true);
    const body = { name: name.value.trim(), quantity: quantity.value.trim() || null, par_level: par.value.trim() || null, notes: notes.value.trim() || null };
    try {
      if (supply) await ctx.app.api(`/supplies/${supply.id}`, { method: 'PATCH', body });
      else await ctx.app.api('/supplies', { method: 'POST', body });
      dialog.close();
      toast(supply ? 'Supply updated.' : 'Supply added.', { tone: 'success' });
      ctx.app.renderRoute();
    } catch (error) {
      errorEl.hidden = false;
      errorEl.textContent = error.message || 'Could not save the supply.';
      setBusy(submit, false);
    }
  });
}

export async function renderSuppliesView(ctx) {
  const { app, t } = ctx;
  const result = await app.api('/supplies');
  const supplies = result.data;
  const head = pageHead({
    eyebrow: t('nav.supplies'),
    title: t('supplies.title'),
    lede: t('supplies.lede'),
    actions: [button('Add supply', { class: 'btn btn--primary', onclick: () => supplyDialog(ctx) }, 'plus')],
  });
  const body = supplies.length
    ? h('section', { class: 'card' }, supplies.map((supply) => supplyRow(supply, ctx)))
    : emptyState('Nothing tracked yet', 'Add toilet paper, dish soap, batteries or whatever the house runs out of at the worst moment.');
  return h('div', {}, head, body, h('p', { class: 'small muted' }, 'Supplies are separate from groceries. “Add to shopping” puts the item on the shared list with its own category, so it never gets mixed into food shopping.'));
}
