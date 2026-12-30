import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = p => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const routes = readdirSync(join(ROOT, 'src/routes')).filter(f => f.endsWith('.svelte'));

test('Bento tokens define the Northern Pastel light palette, radii and macro colors', () => {
  const css = read('src/styles/tokens.css');
  for (const value of ['#F5F6F4', '#FFFFFF', '#E3E6E2', '#2C3531', '#646D6A', '#435B70', '#487368', '#8F755A', '#344A3F']) {
    assert.match(css, new RegExp(value, 'i'), value);
  }
  assert.match(css, /--protein-color:\s*#435B70/);
  assert.match(css, /--carbs-color:\s*#487368/);
  assert.match(css, /--fats-color:\s*#8F755A/);
  assert.match(css, /--macro-protein:\s*var\(--protein-color\)/);
  assert.match(css, /--macro-carbs:\s*var\(--carbs-color\)/);
  assert.match(css, /--macro-fat:\s*var\(--fats-color\)/);
  assert.doesNotMatch(css, /\[data-accent=/);
  assert.match(css, /--radius-lg:\s*18px/);
  assert.match(css, /--shadow-sm:\s*0 1px 2px rgba\(44, 53, 49, 0\.04\)/);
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

test('Diary places Trace in the page header and has no floating FAB', () => {
  const summary = read('src/components/diary/DaySummaryWidget.svelte');
  const diary = read('src/routes/Diary.svelte');
  const trace = read('src/components/ai/Trace.svelte');
  assert.doesNotMatch(summary, /TraceBentoButton|dsw-trace-cell/);
  assert.match(summary, /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(diary, /import TraceBentoButton from '\.\.\/components\/ai\/TraceBentoButton\.svelte';/);
  const headerStart = diary.indexOf('<header bind:this={_diaryHeaderEl} class="page-header diary-header">');
  const headerEnd = diary.indexOf('</header>', headerStart);
  assert.ok(headerStart >= 0 && headerEnd > headerStart);
  assert.match(diary.slice(headerStart, headerEnd), /<TraceBentoButton variant="header" \/>/);
  assert.match(diary, /class:with-trace=\{\$aiEffectivelyEnabled\}/);
  assert.match(diary, /:global\(\.diary-topbar-actions\.with-trace\) \{[\s\S]*?right: calc\(var\(--page-px, 16px\) \+ 46px\);/);
  assert.match(diary, /@media \(max-width: 360px\) \{[\s\S]*?:global\(\.diary-topbar-actions\.with-trace \.water-topbar-badge\) \{[\s\S]*?display: none;/);
  assert.match(diary, /:global\(\.diary-topbar-actions\.with-trace > \.btn-icon\) \{[\s\S]*?width: 32px;/);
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
