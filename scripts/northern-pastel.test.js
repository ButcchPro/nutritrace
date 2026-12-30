import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  COLOR_SCHEMES, DEFAULT_COLOR_SCHEME, normalizeColorScheme,
} from '../src/lib/color-schemes.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const tokens = read('src/styles/tokens.css');
const appearance = read('src/routes/settings/Appearance.svelte');
const settings = read('src/stores/settings.js');
const app = read('src/App.svelte');
const ring = read('src/components/diary/MacroRing.svelte');
const fasting = read('src/components/diary/FastingWidget.svelte');
const nav = read('src/components/layout/BottomNav.svelte');
const diary = read('src/routes/Diary.svelte');
const daySummary = read('src/components/diary/DaySummaryWidget.svelte');
const traceButton = read('src/components/ai/TraceBentoButton.svelte');

test('the old accent presets are replaced by named schemes', () => {
  assert.equal(DEFAULT_COLOR_SCHEME, 'northern-pastel');
  assert.deepEqual(COLOR_SCHEMES.map(s => s.id), ['northern-pastel', 'rose-quartz', 'graphite']);
  assert.equal(normalizeColorScheme('northern-pastel'), 'northern-pastel');
  assert.equal(normalizeColorScheme('rose-quartz'), 'rose-quartz');
  assert.equal(normalizeColorScheme('graphite'), 'graphite');
  for (const old of ['mint', 'blue', 'red', 'purple', 'orange', 'teal', 'pink', 'yellow', 'indigo', 'lime', 'rose', 'cyan', '#ff0000']) {
    assert.equal(normalizeColorScheme(old), 'northern-pastel', old);
  }
  assert.doesNotMatch(tokens, /\[data-accent=/);
  assert.doesNotMatch(appearance, /ACCENT_COLORS|accent-swatch|showColorSheet|applyAccentColor|accentColor/);
  assert.doesNotMatch(appearance, /from '.*Sheet\.svelte'/);
  assert.match(appearance, /scheme-card/);
  assert.match(appearance, /applyColorScheme\(s\.id\)/);
  assert.match(settings, /export const colorScheme = createSettingStore\('colorScheme', 'northern-pastel'\);/);
  assert.match(settings, /export function applyColorScheme\(value\)/);
  assert.doesNotMatch(settings, /export function applyAccentColor|export const accentColor/);
  assert.match(app, /applyColorScheme\(\$colorScheme\)/);
});

test('Northern Pastel defines all specified light tokens and aliases', () => {
  for (const [name, value] of Object.entries({
    '--bg-main': '#F5F6F4',
    '--card-bg': '#FFFFFF',
    '--card-border': '#E3E6E2',
    '--text-primary': '#2C3531',
    '--text-secondary': '#646D6A',
    '--protein-color': '#435B70',
    '--protein-bg': '#EEF2F5',
    '--carbs-color': '#487368',
    '--carbs-bg': '#ECF2F0',
    '--fats-color': '#8F755A',
    '--fats-bg': '#F6F1EC',
    '--fasting-cta': '#344A3F',
    '--fasting-cta-hover': '#2C3F35',
    '--nav-active-bg': '#ECF2F0',
    '--nav-active-fg': '#344A3F',
    '--ring-track': '#EAECE8',
  })) {
    assert.match(tokens, new RegExp(name.replace(/[-]/g, '\\-') + ':\\s*' + value.replace('#', '#'), 'i'), name);
  }
  assert.match(tokens, /--ring-bg:\s*#FFFFFF/);
  assert.match(tokens, /--ring-text:\s*#2C3531/);
  assert.match(tokens, /--ring-muted:\s*#646D6A/);
});

test('the calorie ring is clean white with quiet pastel arcs', () => {
  assert.match(ring, /fill="var\(--ring-bg\)"/);
  assert.match(ring, /stroke="var\(--ring-track\)"/);
  assert.match(ring, /stroke="var\(--protein-color\)"/);
  assert.match(ring, /stroke="var\(--carbs-color\)"/);
  assert.match(ring, /stroke="var\(--fats-color\)"/);
  assert.doesNotMatch(ring, /var\(--macro-calories-dim\)/);
  assert.match(ring, /Outer calorie progress ring/);
  assert.match(ring, /stroke="var\(--macro-calories\)"/);
  assert.match(ring, /opacity="0\.55"/);
  assert.match(ring, /\$: caloriesPct = caloriesGoal \? Math\.min\(\$aCals \/ caloriesGoal, 1\) : 0;/);
  assert.match(ring, /\.ring-cals\s*\{[\s\S]*?color: var\(--ring-text\);/);
  assert.match(ring, /\.ring-unit\s*\{[\s\S]*?color: var\(--ring-muted\);/);
  assert.match(ring, /\.ring-goal\s*\{[\s\S]*?color: var\(--ring-muted\);/);
});

test('the fasting Start CTA is a half-size translucent forest pill', () => {
  const rule = fasting.slice(fasting.indexOf('  .fast-start-btn {'), fasting.indexOf('  .fast-active {'));
  assert.match(rule, /width: 50%; height: 28px;/);
  assert.match(rule, /min-height: 0;/);
  assert.match(rule, /padding: 0 12px;/);
  assert.match(rule, /align-self: center;/);
  assert.match(rule, /border-radius: 20px;/);
  assert.match(rule, /background: color-mix\(in srgb, var\(--fasting-cta\) 70%, transparent\);/);
  assert.match(rule, /color: #FFFFFF;/);
  assert.match(rule, /font-size: 16px;/);
  assert.match(rule, /font-weight: 600;/);
  assert.match(rule, /\.fast-start-btn:hover \{[\s\S]*?var\(--fasting-cta-hover\)/);
});

test('active navigation, the water capsule and the assistant header button use the scheme colors', () => {
  assert.match(nav, /\.nav-pill \{[\s\S]*?background: var\(--nav-active-bg\);/);
  assert.match(nav, /\.nav-tab\.active\s*\{ color: var\(--nav-active-fg\); \}/);
  assert.match(diary, /\.water-topbar-btn \{[\s\S]*?background: var\(--water-capsule-bg\)/);
  assert.match(diary, /\.water-topbar-btn \{[\s\S]*?color: var\(--water-fg\)/);
  assert.match(diary, /\.water-topbar-badge \{[\s\S]*?background: transparent;[\s\S]*?color: var\(--water-fg\)/);
  assert.match(traceButton, /\.trace-bento-btn \{[\s\S]*?color: var\(--assistant-color\);/);
  assert.match(daySummary, /\.dsw-macro-lbl \{[\s\S]*?color: var\(--pill-fg/);
});

test('the scheme copy exists in both source locales', () => {
  for (const file of ['en', 'ru']) {
    const j = JSON.parse(read(`src/i18n/${file}.json`));
    const a = j.ui_settings_general.appearance;
    assert.ok(a.color_scheme);
    assert.ok(a.color_scheme_desc);
    assert.ok(a.schemes.northern_pastel_name);
    assert.equal(a.schemes.northern_pastel_desc, undefined);
  }
  const ru = JSON.parse(read('src/i18n/ru.json'));
  assert.equal(ru.ui_settings_general.appearance.schemes.northern_pastel_name, 'Северная пастель');
});
