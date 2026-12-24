/** Small locale loader with an English fallback. */
export const SUPPORTED_LOCALES = [
  'ar', 'cs', 'de', 'el', 'en', 'es', 'fa', 'fil', 'fr', 'hi', 'hu', 'id', 'it',
  'ja', 'ko', 'nb', 'nl', 'pl', 'pt-BR', 'pt', 'ru', 'sv', 'tr', 'uk', 'vi', 'zh-Hant', 'zh',
];
export const LOCALE_NAMES = {
  ar: 'العربية', cs: 'Čeština', de: 'Deutsch', el: 'Ελληνικά', en: 'English', es: 'Español',
  fa: 'فارسی', fil: 'Filipino', fr: 'Français', hi: 'हिन्दी', hu: 'Magyar', id: 'Bahasa Indonesia',
  it: 'Italiano', ja: '日本語', ko: '한국어', nb: 'Norsk bokmål', nl: 'Nederlands', pl: 'Polski',
  'pt-BR': 'Português (Brasil)', pt: 'Português', ru: 'Русский', sv: 'Svenska', tr: 'Türkçe',
  uk: 'Українська', vi: 'Tiếng Việt', 'zh-Hant': '繁體中文', zh: '简体中文',
};

let currentLocale = 'en';
let messages = {};
let fallbackMessages = {};
let loaded = false;

function normalizeLocale(value) {
  const raw = String(value || '').replace('_', '-');
  if (SUPPORTED_LOCALES.includes(raw)) return raw;
  const lower = raw.toLowerCase();
  const exact = SUPPORTED_LOCALES.find((loc) => loc.toLowerCase() === lower);
  if (exact) return exact;
  const base = lower.split('-')[0];
  return SUPPORTED_LOCALES.find((loc) => loc.toLowerCase() === base) || 'en';
}

async function loadFile(locale) {
  const response = await fetch(`/locales/${encodeURIComponent(locale)}.json`, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`Locale ${locale} unavailable`);
  return response.json();
}

export async function initI18n(locale = null) {
  const stored = (() => { try { return localStorage.getItem('roost.locale'); } catch { return null; } })();
  const requested = normalizeLocale(locale || stored || navigator.language || 'en');
  if (!loaded) {
    try { fallbackMessages = await loadFile('en'); } catch { fallbackMessages = {}; }
  }
  currentLocale = requested;
  if (requested === 'en') messages = fallbackMessages;
  else {
    try { messages = await loadFile(requested); } catch { messages = fallbackMessages; currentLocale = 'en'; }
  }
  loaded = true;
  document.documentElement.lang = currentLocale;
  return currentLocale;
}

export async function setLocale(locale) {
  const next = normalizeLocale(locale);
  try { localStorage.setItem('roost.locale', next); } catch { /* ignore */ }
  return initI18n(next);
}

export function getLocale() { return currentLocale; }

export function t(key, vars = {}) {
  const value = messages[key] ?? fallbackMessages[key] ?? key;
  return String(value).replace(/\{([a-zA-Z0-9_]+)\}/g, (_, name) => (
    vars[name] === undefined || vars[name] === null ? '' : String(vars[name])
  ));
}

export function localeName(locale) { return LOCALE_NAMES[locale] || locale; }
