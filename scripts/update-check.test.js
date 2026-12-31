/**
 * Server update-check policy remains as a legacy API for older installed
 * clients. The current web/PWA client no longer exposes release checks or
 * install controls: it only prompts when its own service worker has a new
 * bundle waiting.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const policy  = read('../server/lib/update-check.js');
const route   = read('../server/routes/updates.js');
const settings = read('../src/routes/Settings.svelte');
const wizard  = read('../src/routes/Wizard.svelte');
const banner  = read('../src/components/UpdateBanner.svelte');
const app     = read('../src/App.svelte');

test('the instance asks GitHub only when the legacy setting says so', () => {
  assert.match(policy, /export function updateCheckEnabled\(\) \{\s*if \(envLocksUpdateCheck\(\)\) return false;\s*return _get\(KEY\) === '1';/);
  // The guard sits before anything that could fetch.
  const at = route.indexOf("router.get('/server-status'");
  const handler = route.slice(at, route.indexOf('await _fetchLatest(channel)', at));
  assert.ok(handler.includes('if (!updateCheckEnabled())'), 'guarded before the fetch');
  assert.match(handler, /return res\.json\(\{ disabled: true/);
});

test('UPDATE_CHECK=off wins over the legacy setting and refuses to be turned on', () => {
  assert.match(policy, /export function envLocksUpdateCheck\(\) \{\s*return \/\^\(0\|off\|false\|no\)\$\/i\.test/);
  const put = route.slice(route.indexOf("router.put('/config'"));
  assert.match(put, /if \(envLocksUpdateCheck\(\)\) return res\.status\(409\)/);
});

test('an existing instance keeps the legacy policy; a fresh one waits', () => {
  assert.match(policy, /export function initUpdateCheckSetting\(\)/);
  assert.match(policy, /SELECT 1 FROM users LIMIT 1/);
  assert.match(policy, /_set\(KEY, existing \? '1' : '0'\);/);
  assert.match(read('../server/index.js'), /initUpdateCheckSetting\(\);/, 'runs at startup');
});

test('Settings exposes no release-check or install section', () => {
  assert.doesNotMatch(settings, /import Updates\s+from '\.\/settings\/Updates\.svelte'/);
  assert.doesNotMatch(settings, /titleKey: 'settings\.updates\.section'/);
  assert.doesNotMatch(settings, /toggleSection\('updates'\)/);
  assert.doesNotMatch(settings, /updates:\s+\[/);
  assert.match(settings, /\$: if \(currentSection === 'updates'\) push\('\/settings'\)/, 'old bookmarks go back to Settings');
});

test('the setup wizard no longer asks about update checks', () => {
  assert.doesNotMatch(wizard, /'updates'/);
  assert.doesNotMatch(wizard, /updateChecks|_saveUpdateChoice|wizard\.updates/);
});

test('the web app and banner use only the PWA service-worker update flow', () => {
  assert.doesNotMatch(banner, /lib\/updates\.js|settings\/updates|available_headline|banner_view|install_downloaded/);
  assert.match(banner, /\{#if \$pwaUpdateReady && !_pwaSessionDismissed\}/);
  assert.match(banner, /applyPwaUpdate/);
  assert.doesNotMatch(app, /lib\/updates\.js|checkForUpdate|migrateAutoCheck|updateCheckInterval/);
  assert.match(app, /registerPwaSw/);
  assert.match(app, /checkForPwaUpdate/);
});

test('the obsolete client release checker and settings page are removed', () => {
  for (const file of [
    '../src/lib/updates.js',
    '../src/components/settings/SettingsUpdates.svelte',
    '../src/routes/settings/Updates.svelte',
  ]) {
    assert.equal(existsSync(new URL(file, import.meta.url)), false, file);
  }
});
