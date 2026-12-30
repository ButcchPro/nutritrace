import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = p => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const routes = readdirSync(join(ROOT, 'src/routes')).filter(f => f.endsWith('.svelte'));

test('Bento tokens define the light palette, radii and fixed macro colors', () => {
  const css = read('src/styles/tokens.css');
  for (const value of ['#F4F5F7', '#FFFFFF', '#E5E7EB', '#111827', '#6B7280', '#7C3AED', '#059669', '#D97706']) {
    assert.match(css, new RegExp(value, 'i'), value);
  }
  assert.match(css, /--macro-protein:\s*#7C3AED/);
  assert.match(css, /--macro-carbs:\s*#059669/);
  assert.match(css, /--macro-fat:\s*#D97706/);
  assert.match(css, /--macro-calories:\s*#D97706/);
  assert.match(css, /--radius-lg:\s*18px/);
  assert.match(css, /--shadow-sm:\s*0 1px 2px rgba\(0, 0, 0, 0\.03\)/);
});

test('shared page headers are static Bento headers with no banner variants', () => {
  const base = read('src/styles/base.css');
  assert.match(base, /\.page-header \{[\s\S]*?background: var\(--bg\);/);
  assert.match(base, /\.page-header h1 \{[\s\S]*?color: var\(--text-1\);/);
  assert.doesNotMatch(base, /banner-gradient|banner-animated|banner-animation-|radial-gradient/);
  assert.doesNotMatch(base, /background-clip:\s*text/);
  assert.doesNotMatch(base, /\.card:hover[\s\S]*?translateY/);
});

test('the banner setting is gone from Appearance and every route', () => {
  const appearance = read('src/routes/settings/Appearance.svelte');
  assert.doesNotMatch(appearance, /bannerStyle|bannerAnimation|page_banners|banner_animated|banner_gradient|banner_off/);
  for (const file of routes) {
    const src = read(`src/routes/${file}`);
    assert.doesNotMatch(src, /banner-gradient|banner-animated|pageBanners|bannerStyle/, file);
  }
  const app = read('src/App.svelte');
  assert.doesNotMatch(app, /bannerStyle|bannerAnimation|pageBanners|banner-gradient-mode|banner-animated-mode/);
});

test('navigation and common controls use solid Bento surfaces instead of gradients', () => {
  for (const file of [
    'src/styles/buttons.css',
    'src/components/layout/BottomNav.svelte',
    'src/components/layout/Sidebar.svelte',
    'src/components/settings/Toggle.svelte',
    'src/components/ai/Trace.svelte',
  ]) {
    assert.doesNotMatch(read(file), /linear-gradient|radial-gradient/, file);
  }
  const nav = read('src/components/layout/BottomNav.svelte');
  assert.match(nav, /background: var\(--surface-1\);/);
  assert.match(nav, /box-shadow: none;/);
});

test('Diary embeds Trace as a fourth Bento cell and has no floating FAB', () => {
  const summary = read('src/components/diary/DaySummaryWidget.svelte');
  const trace = read('src/components/ai/Trace.svelte');
  assert.match(summary, /TraceBentoButton/);
  assert.match(summary, /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/);
  assert.match(summary, /dsw-trace-cell/);
  assert.doesNotMatch(summary, /border-left:\s*3px/);
  assert.doesNotMatch(trace, /class="ai-fab"/);
  assert.match(read('src/components/ai/TraceBentoButton.svelte'), /class="trace-bento-btn"/);
});

test('the main tabs and sidebar still provide access to Trace without a FAB', () => {
  for (const file of ['Foods.svelte', 'Statistics.svelte', 'Goals.svelte', 'Settings.svelte', 'Wellness.svelte']) {
    const src = read(`src/routes/${file}`);
    assert.match(src, /TraceBentoButton variant="header"/, file);
  }
  const sidebar = read('src/components/layout/Sidebar.svelte');
  assert.match(sidebar, /openTrace\(\)/);
  assert.match(sidebar, /trace\.fab\.open_short/);
  assert.match(read('src/components/ai/TraceBentoButton.svelte'), /data-no-pull-sync/);
});

test('fasting is a full-width Bento card with a graphite finish action', () => {
  const fasting = read('src/components/diary/FastingWidget.svelte');
  assert.doesNotMatch(fasting, /border-left:\s*3px/);
  assert.doesNotMatch(fasting, /linear-gradient/);
  assert.match(fasting, /width: 100%;/);
  assert.match(fasting, /\.fast-end-btn \{[\s\S]*?background: #1F2937;[\s\S]*?color: #FFFFFF;/);
  assert.match(fasting, /\.fast-progress-fill \{[\s\S]*?background: var\(--macro-fat\);/);
});

test('the Diary date bar and bottom summary use solid surfaces, not glass blur', () => {
  const diary = read('src/routes/Diary.svelte');
  const dateBar = diary.slice(diary.indexOf('  .diary-date-bar {'), diary.indexOf('  .date-btn {'));
  assert.match(dateBar, /background: var\(--bg\);/);
  assert.doesNotMatch(dateBar, /backdrop-filter/);
  const bottom = diary.slice(diary.indexOf('  .diary-bottom-bar {'), diary.indexOf('  @keyframes goal-pulse'));
  assert.match(bottom, /background: var\(--surface-1\);/);
  assert.doesNotMatch(bottom, /backdrop-filter/);
});
