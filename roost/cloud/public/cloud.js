/* Roost Cloud signup page: tiny, dependency-free client. */
(() => {
  const signupForm = document.getElementById('signup-form');
  const signupError = document.getElementById('signup-error');
  const signupSubmit = document.getElementById('signup-submit');
  const householdName = document.getElementById('household-name');
  const slugInput = document.getElementById('slug');
  const slugSuffix = document.getElementById('slug-suffix');
  const openForm = document.getElementById('open-form');
  const openSlug = document.getElementById('open-slug');
  const openSuffix = document.getElementById('open-slug-suffix');
  const openError = document.getElementById('open-error');

  let config = {
    domain: location.hostname === '127.0.0.1' || location.hostname === 'localhost' ? 'localhost' : location.hostname,
    scheme: location.protocol.replace(':', '') || 'http',
    public_port: location.port || null,
  };
  let slugTouched = false;

  function suffixText() {
    const port = config.public_port ? `:${config.public_port}` : '';
    return `.${config.domain}${port}`;
  }

  function applyConfig(next) {
    if (!next) return;
    config = { ...config, ...next };
    const suffix = suffixText();
    slugSuffix.textContent = suffix;
    openSuffix.textContent = suffix;
    document.querySelectorAll('.address-input__suffix').forEach((node) => {
      node.title = `Your household address ends with ${suffix}`;
    });
    if (config.signup_enabled === false) {
      signupForm.querySelectorAll('input, button').forEach((node) => { node.disabled = true; });
      showError(signupError, 'New household signup is paused for now. Already have an address? Open it below.');
    }
    const billingNote = document.getElementById('billing-note');
    if (billingNote && config.billing_enabled === true) {
      billingNote.textContent = 'Subscriptions are available after setup. The owner can start the trial and manage billing inside Settings.';
      billingNote.hidden = false;
    }
    const codeField = document.getElementById('signup-code-field');
    const codeInput = document.getElementById('signup-code');
    if (codeField && codeInput) {
      const required = config.signup_code_required === true;
      codeField.hidden = !required;
      codeInput.required = required;
    }
  }

  function slugify(value) {
    return String(value || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30)
      .replace(/-+$/g, '');
  }

  function householdUrl(slug) {
    const port = config.public_port ? `:${config.public_port}` : '';
    return `${config.scheme}://${slug}.${config.domain}${port}`;
  }

  function showError(node, message) {
    node.textContent = message;
    node.hidden = false;
  }

  function hideError(node) {
    node.textContent = '';
    node.hidden = true;
  }

  function busy(button, next, label) {
    button.disabled = next;
    if (label) button.textContent = label;
  }

  async function loadConfig() {
    try {
      const response = await fetch('/api/v1/cloud/config', { headers: { Accept: 'application/json' } });
      if (!response.ok) return;
      const payload = await response.json();
      applyConfig(payload?.data);
    } catch {
      applyConfig(config);
    }
  }

  householdName.addEventListener('input', () => {
    if (slugTouched) return;
    slugInput.value = slugify(householdName.value);
  });

  slugInput.addEventListener('input', () => {
    const clean = slugify(slugInput.value);
    if (clean !== slugInput.value) slugInput.value = clean;
    slugTouched = Boolean(slugInput.value);
    hideError(signupError);
  });

  signupForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    hideError(signupError);
    if (!signupForm.checkValidity()) {
      signupForm.reportValidity();
      return;
    }
    busy(signupSubmit, true, 'Making your household…');
    const form = new FormData(signupForm);
    const body = {
      slug: String(form.get('slug') || '').trim().toLowerCase(),
      household_name: String(form.get('household_name') || '').trim(),
      mode: String(form.get('mode') || 'roommates'),
      owner_display_name: String(form.get('owner_display_name') || '').trim(),
      owner_username: String(form.get('owner_username') || '').trim(),
      password: String(form.get('password') || ''),
      owner_email: String(form.get('owner_email') || '').trim() || undefined,
      signup_code: String(form.get('signup_code') || '').trim() || undefined,
    };
    try {
      const response = await fetch('/api/v1/cloud/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || 'Could not create your household. Please try again.');
      const url = payload?.data?.bootstrap_url;
      if (!url) throw new Error('Your household was created, but its opening link was missing. Try opening it from the household address.');
      busy(signupSubmit, true, 'Opening your household…');
      window.location.assign(url);
    } catch (error) {
      showError(signupError, error.message || 'Could not create your household. Please try again.');
      busy(signupSubmit, false, 'Make my household');
    }
  });

  openForm.addEventListener('submit', (event) => {
    event.preventDefault();
    hideError(openError);
    const slug = slugify(openSlug.value);
    if (!/^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/.test(slug)) {
      showError(openError, 'Enter your household address (3–30 lowercase letters, numbers or hyphens).');
      openSlug.focus();
      return;
    }
    window.location.assign(`${householdUrl(slug)}/`);
  });

  openSlug.addEventListener('input', () => {
    const clean = slugify(openSlug.value);
    if (clean !== openSlug.value) openSlug.value = clean;
    hideError(openError);
  });

  loadConfig();
})();
