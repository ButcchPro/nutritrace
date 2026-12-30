import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  COLOR_SCHEMES, normalizeColorScheme,
} from '../src/lib/color-schemes.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const tokens = read('src/styles/tokens.css');
const appearance = read('src/routes/settings/Appearance.svelte');
const en = JSON.parse(read('src/i18n/en.json'));
const ru = JSON.parse(read('src/i18n/ru.json'));

function block(start, end) {
  const from = tokens.indexOf(start);
  const to = tokens.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `missing block ${start}`);
  return tokens.slice(from, to);
}

function assertGraphiteFamily(source) {
  const hexes = [...source.matchAll(/#[0-9a-fA-F]{6}\b/g)].map(m => m[0]);
  assert.ok(hexes.length > 20, 'expected a full palette');
  for (const hex of hexes) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 36, `${hex} must stay a graphite shade`);
    assert.ok(b >= r, `${hex} must stay cool graphite`);
  }
}

const light = block('/* --- Graphite / light --- */', '/* --- Graphite / dark --- */');
const dark = block('/* --- Graphite / dark --- */', '/* --- Spacing & Shape --- */');
const darkBase = block('/* --- Northern Pastel / dark adaptation --- */', '/* --- Northern Pastel / light --- */');

test('Graphite is registered as the monochrome third scheme', () => {
  assert.deepEqual(COLOR_SCHEMES.map(s => s.id), ['northern-pastel', 'rose-quartz', 'graphite']);
  const scheme = COLOR_SCHEMES.find(s => s.id === 'graphite');
  assert.deepEqual(scheme.swatches, ['#39434E', '#53606D', '#6F7C89', '#3F4750']);
  assert.equal(scheme.descKey, undefined);
  assert.equal(normalizeColorScheme('graphite'), 'graphite');
  assert.match(appearance, /COLOR_SCHEMES\.map/);
  assert.match(appearance, /applyColorScheme\(s\.id\)/);
  assert.doesNotMatch(appearance, /scheme-desc|scheme-preview|scheme-check/);
});

test('Graphite light tokens are a single cool graphite family', () => {
  assertGraphiteFamily(light);
  const expected = {
    '--bg': '#F5F6F7', '--surface-1': '#FFFFFF', '--surface-2': '#F0F2F4',
    '--card-border': '#E1E4E8', '--text-1': '#2F353C', '--text-2': '#6B727C',
    '--accent': '#3F4750', '--protein-color': '#39434E', '--protein-bg': '#E7EBEF',
    '--carbs-color': '#53606D', '--carbs-bg': '#EEF1F4', '--fats-color': '#6F7C89',
    '--fats-bg': '#F3F5F7', '--water-blue': '#53606D', '--nav-active-bg': '#E8ECEF',
    '--ring-track': '#E3E7EB', '--fasting-cta': '#3F4750',
  };
  for (const [name, value] of Object.entries(expected)) {
    assert.match(light, new RegExp(`${name}:\\s*${value}`));
  }
});

test('Graphite has a dark adaptation and Northern Pastel keeps its dark base', () => {
  assert.match(tokens, /\[data-theme="dark"\]\[data-scheme="graphite"\]/);
  assertGraphiteFamily(dark);
  assert.match(dark, /--bg:\s*#16191D/);
  assert.match(dark, /--surface-1:\s*#20242A/);
  assert.match(dark, /--accent:\s*#B8C2CE/);
  assert.match(dark, /--protein-color:\s*#BDC9D6/);
  assert.match(dark, /--carbs-color:\s*#9CACBC/);
  assert.match(dark, /--fats-color:\s*#8394A6/);
  assert.match(dark, /--ring-track:\s*#39424C/);
  assert.match(dark, /--fasting-cta:\s*#7C8C9E/);
  assert.match(darkBase, /--bg:\s*#171C1A/);
  assert.match(darkBase, /--accent:\s*#9BC2B2/);
  assert.doesNotMatch(darkBase, /#16191D|#B8C2CE|#20242A/);
});

test('Graphite name is localized and cards keep only name plus four squares', () => {
  assert.equal(ru.ui_settings_general.appearance.schemes.graphite_name, 'Графит');
  assert.equal(en.ui_settings_general.appearance.schemes.graphite_name, 'Graphite');
  for (const locale of [en, ru]) {
    const schemes = locale.ui_settings_general.appearance.schemes;
    for (const key of ['northern_pastel_name', 'rose_quartz_name', 'graphite_name']) assert.ok(schemes[key]);
    assert.equal(Object.keys(schemes).length, 3);
  }
  assert.match(appearance, /class="scheme-name"/);
  assert.match(appearance, /class="scheme-swatches"/);
  assert.equal(COLOR_SCHEMES.every(s => s.swatches.length === 4), true);
});
