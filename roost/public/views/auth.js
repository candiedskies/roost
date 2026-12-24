/** Setup, sign-in and invite acceptance screens. */
import { h, field, button, setBusy, toast, appendChildren } from '/ui.js';

function authPanel(tagline) {
  const t = (key) => arguments.length ? null : null;
  return null;
}

function brandPanel(t, tagline) {
  return h('section', { class: 'auth__panel', 'aria-label': 'About Roost' },
    h('a', { class: 'brand', href: '/' },
      h('img', { class: 'brand__mark', src: '/icons/icon.svg', alt: '', width: 48, height: 48 }),
      h('span', { class: 'brand__name' }, t('brand.name'))),
    h('div', { class: 'auth__story' },
      h('h1', {}, tagline),
      h('p', {}, t('brand.tagline'))));
}

function authScreen({ t, kicker, title, lede, form, footer = null, tagline = null }) {
  const storyTagline = tagline || t('brand.tagline');
  return h('div', { class: 'auth' },
    brandPanel(t, storyTagline),
    h('section', { class: 'auth__body' },
      h('div', { class: 'auth__form-wrap' },
        h('p', { class: 'auth__kicker' }, kicker || t('brand.name')),
        h('h1', { class: 'auth__title' }, title),
        lede ? h('p', { class: 'auth__lede' }, lede) : null,
        form,
        footer)));
}

function errorNode() {
  return h('div', { class: 'banner banner--danger', role: 'alert', hidden: true, 'data-auth-error': 'true' });
}

function showFormError(errorNodeEl, message) {
  errorNodeEl.hidden = false;
  errorNodeEl.textContent = message;
}

function hideFormError(errorNodeEl) {
  errorNodeEl.hidden = true;
  errorNodeEl.textContent = '';
}

function modeCards(t) {
  const modes = [
    { id: 'roommates', icon: 'users' },
    { id: 'couple', icon: 'heart' },
  ];
  return h('div', { class: 'radio-cards', role: 'radiogroup', 'aria-label': 'Household mode' },
    ...modes.map((mode, index) => h('label', { class: 'mode-card' },
      h('input', { type: 'radio', name: 'mode', value: mode.id, checked: index === 0, required: true }),
      h('span', { class: 'mode-card__title' },
        h('span', { class: 'mode-card__mark', 'aria-hidden': 'true' }),
        t(`mode.${mode.id}.label`)),
      h('span', { class: 'mode-card__tag' }, t(`mode.${mode.id}.tagline`)))));
}

export async function renderSetupView(app) {
  const t = app.t;
  const errorEl = errorNode();
  const householdName = h('input', { class: 'input', name: 'household_name', type: 'text', required: true, maxlength: 80, autocomplete: 'organization', placeholder: 'Oak Street 14' });
  const username = h('input', { class: 'input', name: 'username', type: 'text', required: true, minlength: 3, maxlength: 64, autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' });
  const displayName = h('input', { class: 'input', name: 'display_name', type: 'text', required: true, maxlength: 80, autocomplete: 'name' });
  const password = h('input', { class: 'input', name: 'password', type: 'password', required: true, minlength: 8, maxlength: 200, autocomplete: 'new-password' });
  const submit = button(t('auth.createHousehold'), { class: 'btn btn--primary btn--block', type: 'submit' }, 'arrowRight');
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    field(t('auth.householdName'), householdName, { hint: 'What should the two of you — or the whole house — see at the top?', forId: 'setup-household' }),
    h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'How should Roost feel?'), modeCards(t), h('span', { class: 'field__hint' }, 'This shapes the modules, labels, permissions and dashboard. You can invite people right after.')),
    h('div', { class: 'form__row form__row--two' },
      field(t('auth.username'), username, { hint: 'Used to sign in.', forId: 'setup-username' }),
      field(t('auth.displayName'), displayName, { forId: 'setup-name' })),
    field(t('auth.password'), password, { hint: 'At least 8 characters.', forId: 'setup-password' }),
    submit);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideFormError(errorEl);
    const mode = form.querySelector('input[name="mode"]:checked')?.value;
    const body = {
      household_name: householdName.value.trim(),
      mode,
      username: username.value.trim(),
      display_name: displayName.value.trim(),
      password: password.value,
    };
    if (password.value.length < 8) return showFormError(errorEl, 'Use at least 8 characters for your password.');
    setBusy(submit, true);
    try {
      const result = await app.api('/auth/setup', { method: 'POST', body });
      app.setSession(result.data);
    } catch (error) {
      showFormError(errorEl, error.message || 'Could not set up the household.');
      setBusy(submit, false);
    }
  });

  return authScreen({
    t,
    kicker: t('auth.setupKicker'),
    title: t('auth.setupTitle'),
    lede: t('auth.setupLede'),
    form,
  });
}

export async function renderLoginView(app) {
  const t = app.t;
  const errorEl = errorNode();
  const username = h('input', { class: 'input', name: 'username', type: 'text', required: true, autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' });
  const password = h('input', { class: 'input', name: 'password', type: 'password', required: true, autocomplete: 'current-password' });
  const submit = button(t('auth.signIn'), { class: 'btn btn--primary btn--block', type: 'submit' }, 'arrowRight');
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    field(t('auth.username'), username, { forId: 'login-username' }),
    field(t('auth.password'), password, { forId: 'login-password' }),
    submit);
  if (app.state.bootError) showFormError(errorEl, app.state.bootError);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideFormError(errorEl);
    if (!username.value.trim() || !password.value) return showFormError(errorEl, 'Enter your username and password.');
    setBusy(submit, true);
    try {
      const result = await app.api('/auth/login', { method: 'POST', body: { username: username.value.trim(), password: password.value } });
      app.setSession(result.data);
    } catch (error) {
      showFormError(errorEl, error.message || 'Could not sign in.');
      setBusy(submit, false);
    }
  });

  return authScreen({
    t,
    kicker: t('brand.name'),
    title: t('auth.welcomeBack'),
    lede: t('auth.signInLede'),
    form,
    footer: h('p', { class: 'auth__foot' }, t('auth.needInvite')),
  });
}

export async function renderJoinView(app, token) {
  const t = app.t;
  let invite = null;
  try {
    const result = await app.api(`/household/invites/${encodeURIComponent(token)}`);
    invite = result.data;
  } catch (error) {
    return authScreen({
      t,
      kicker: t('brand.name'),
      title: t('auth.invalidInvite'),
      lede: error?.message || 'Ask for a fresh invite link.',
      form: h('div', { class: 'stack' },
        h('a', { class: 'btn btn--primary btn--block', href: '/' }, t('auth.haveAccount'))),
    });
  }
  const errorEl = errorNode();
  const username = h('input', { class: 'input', name: 'username', type: 'text', required: true, minlength: 3, maxlength: 64, autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false' });
  const displayName = h('input', { class: 'input', name: 'display_name', type: 'text', required: true, maxlength: 80, autocomplete: 'name' });
  const password = h('input', { class: 'input', name: 'password', type: 'password', required: true, minlength: 8, maxlength: 200, autocomplete: 'new-password' });
  const submit = button(t('auth.joinButton'), { class: 'btn btn--primary btn--block', type: 'submit' }, 'arrowRight');
  const form = h('form', { class: 'form', novalidate: true },
    errorEl,
    h('div', { class: 'card card--tint card--flat' },
      h('p', { class: 'card__eyebrow' }, t('nav.people')),
      h('p', { class: 'card__title' }, invite.household_name),
      h('p', { class: 'card__body' }, t('auth.joinLede', { inviter: invite.inviter_name, household: invite.household_name }))),
    h('div', { class: 'form__row form__row--two' },
      field(t('auth.username'), username, { forId: 'join-username' }),
      field(t('auth.displayName'), displayName, { forId: 'join-name' })),
    field(t('auth.password'), password, { hint: 'At least 8 characters.', forId: 'join-password' }),
    submit);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideFormError(errorEl);
    if (password.value.length < 8) return showFormError(errorEl, 'Use at least 8 characters for your password.');
    setBusy(submit, true);
    try {
      const result = await app.api('/household/join', { method: 'POST', body: {
        token,
        username: username.value.trim(),
        display_name: displayName.value.trim(),
        password: password.value,
      } });
      history.replaceState({}, '', '/');
      app.setSession({ ...result.data, csrfToken: app.state.session?.csrfToken });
    } catch (error) {
      showFormError(errorEl, error.message || 'Could not join the household.');
      setBusy(submit, false);
    }
  });

  return authScreen({
    t,
    kicker: t(`mode.${invite.mode.id}.label`),
    title: t('auth.joinTitle', { household: invite.household_name }),
    lede: t('auth.joinLede', { inviter: invite.inviter_name, household: invite.household_name }),
    tagline: t(invite.mode.taglineKey),
    form,
  });
}
