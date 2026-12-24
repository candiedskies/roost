import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SUPPORTED_LOCALES } from '../roost/public/i18n.js';

const PUBLIC = new URL('../roost/public/', import.meta.url);
const read = (file) => readFileSync(new URL(file, PUBLIC), 'utf8');

test('PWA shell, manifest, icons and all 27 locale files are present', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.name, 'Roost');
  assert.equal(manifest.short_name, 'Roost');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.display, 'standalone');
  assert.match(manifest.theme_color, /^#[0-9a-f]{6}$/i);
  assert.equal(SUPPORTED_LOCALES.length, 27);
  for (const locale of SUPPORTED_LOCALES) {
    const file = `locales/${locale}.json`;
    assert.ok(existsSync(new URL(file, PUBLIC)), `${file} exists`);
    const messages = JSON.parse(read(file));
    assert.equal(messages['brand.name'], 'Roost', `${locale} brand name`);
  }
  for (const icon of manifest.icons) {
    assert.ok(existsSync(new URL(`.${icon.src}`, PUBLIC)), `${icon.src} exists`);
  }
  const html = read('index.html');
  assert.match(html, /<link rel="manifest" href="\/manifest.webmanifest">/);
  assert.match(html, /<script type="module" src="\/app.js">/);
  assert.match(html, /class="skip-link"/);
  assert.doesNotMatch(html, /Yuvomi/i);
  const sw = read('sw.js');
  assert.match(sw, /url\.pathname\.startsWith\('\/api\/'\)/);
  assert.doesNotMatch(sw, /https?:\/\//);
  const css = read('styles.css');
  assert.doesNotMatch(css, /@import|fonts\.googleapis|cdn/i);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /:focus-visible/);
});

test('app.js imports resolve to real view modules and no external script is loaded', () => {
  const app = read('app.js');
  const imports = [...app.matchAll(/from '(\/views\/[^']+)'/g)].map((match) => match[1]);
  assert.ok(imports.length >= 9);
  for (const spec of imports) {
    assert.ok(existsSync(new URL(`.${spec}`, PUBLIC)), `${spec} exists`);
    assert.match(spec, /^\/views\/[a-z]+\.js$/);
  }
  assert.doesNotMatch(app, /https?:\/\//);
});

test('the shipped static app does not mention the old family-planner name', () => {
  for (const file of ['index.html', 'app.js', 'styles.css', 'ui.js', 'manifest.webmanifest']) {
    assert.doesNotMatch(read(file), /Yuvomi/i, `${file} is clean`);
  }
});
