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

test('Rose Quartz is registered as the second light scheme', () => {
  assert.deepEqual(COLOR_SCHEMES.map(s => s.id), ['northern-pastel', 'rose-quartz', 'graphite']);
  const scheme = COLOR_SCHEMES.find(s => s.id === 'rose-quartz');
  assert.deepEqual(scheme.swatches, ['#8E4A67', '#B76A7A', '#B05A4B', '#7E3F52']);
  assert.equal(scheme.swatches.length, 4);
  assert.equal(normalizeColorScheme('rose-quartz'), 'rose-quartz');
  assert.equal(normalizeColorScheme('northern-pastel'), 'northern-pastel');
  assert.equal(normalizeColorScheme('mint'), 'northern-pastel');
  assert.match(appearance, /COLOR_SCHEMES\.map/);
  assert.match(appearance, /applyColorScheme\(s\.id\)/);
});

test('Rose Quartz defines the agreed light tokens', () => {
  const expected = {
    '--bg-main': '#F8F4F5',
    '--card-bg': '#FFFFFF',
    '--card-border': '#E9DEE1',
    '--text-primary': '#3B2F33',
    '--text-secondary': '#75686D',
    '--protein-color': '#8E4A67',
    '--protein-bg': '#F6E9EF',
    '--carbs-color': '#B76A7A',
    '--carbs-bg': '#FCECEF',
    '--fats-color': '#B05A4B',
    '--fats-bg': '#F9E9E3',
    '--accent': '#7E3F52',
    '--accent-dim': '#FBE9ED',
    '--nav-active-bg': '#FBE9ED',
    '--nav-active-fg': '#7E3F52',
    '--water-capsule-bg': '#FBE9ED',
    '--water-fg': '#B76A7A',
    '--assistant-color': '#B76A7A',
    '--ring-bg': '#FFFFFF',
    '--ring-track': '#F2E6E9',
    '--ring-text': '#3B2F33',
    '--ring-muted': '#75686D',
    '--fasting-cta': '#7E3F52',
  };
  for (const [name, value] of Object.entries(expected)) {
    assert.match(
      tokens,
      new RegExp(name.replace(/[-]/g, '\\-') + ':\\s*' + value, 'i'),
      name,
    );
  }
  assert.match(tokens, /\[data-theme="light"\]\[data-scheme="rose-quartz"\]/);
  assert.match(tokens, /--macro-protein:\s*var\(--protein-color\)/);
  assert.match(tokens, /--macro-carbs:\s*var\(--carbs-color\)/);
  assert.match(tokens, /--macro-fat:\s*var\(--fats-color\)/);
  assert.match(tokens, /--macro-calories:\s*#7E3F52/);
  assert.match(tokens, /--success:\s*#5F8A72/);
  assert.match(tokens, /--danger:\s*#A8323E/);
});

test('Rose Quartz has a dark adaptation while Northern Pastel keeps its dark base', () => {
  const darkBase = tokens.slice(tokens.indexOf('/* --- Northern Pastel / dark adaptation --- */'), tokens.indexOf('/* --- Northern Pastel / light --- */'));
  const roseLight = tokens.slice(tokens.indexOf('/* --- Rose Quartz / light --- */'), tokens.indexOf('/* --- Rose Quartz / dark adaptation --- */'));
  const roseDark = tokens.slice(tokens.indexOf('/* --- Rose Quartz / dark adaptation --- */'), tokens.indexOf('/* --- Spacing & Shape --- */'));
  assert.ok(darkBase.length > 0 && roseLight.length > 0 && roseDark.length > 0);
  for (const roseToken of ['#F8F4F5', '#8E4A67', '#B76A7A', '#B05A4B', '#7E3F52']) {
    assert.doesNotMatch(darkBase, new RegExp(roseToken, 'i'), `${roseToken} must not alter the dark base`);
  }
  assert.match(darkBase, /--bg:\s*#171C1A/);
  assert.match(darkBase, /--accent:\s*#9BC2B2/);
  assert.match(roseLight, /\[data-theme="light"\]\[data-scheme="rose-quartz"\]/);
  assert.match(roseLight, /--bg:\s*#F8F4F5/);
  assert.match(roseLight, /--accent:\s*#7E3F52/);
  assert.match(roseDark, /\[data-theme="dark"\]\[data-scheme="rose-quartz"\]/);
  assert.match(roseDark, /--bg:\s*#1D1719/);
  assert.match(roseDark, /--accent:\s*#D59AB0/);
  assert.match(roseDark, /--protein-color:\s*#C89BB4/);
  assert.match(roseDark, /--ring-track:\s*#4A3A40/);
  assert.match(roseDark, /--fasting-cta:\s*#A25E74/);
});

test('both scheme names are localized and the old descriptions are gone', () => {
  for (const j of [en, ru]) {
    const s = j.ui_settings_general.appearance.schemes;
    assert.ok(s.rose_quartz_name);
    assert.equal(s.rose_quartz_desc, undefined);
    assert.equal(s.northern_pastel_desc, undefined);
  }
  assert.equal(ru.ui_settings_general.appearance.schemes.rose_quartz_name, 'Розовый кварц');
  assert.equal(en.ui_settings_general.appearance.schemes.rose_quartz_name, 'Rose Quartz');
});

test('scheme cards show only a name and four color squares', () => {
  assert.match(appearance, /class="scheme-name"/);
  assert.match(appearance, /class="scheme-swatches"/);
  assert.match(appearance, /\{#each s\.swatches as sw\}/);
  assert.doesNotMatch(appearance, /scheme-desc|scheme-preview|scheme-check/);
  for (const scheme of COLOR_SCHEMES) assert.equal(scheme.swatches.length, 4);
});
