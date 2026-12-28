import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const main = read('src/main.js');
const i18n = read('src/i18n/index.js');

test('boot starts i18n with the saved language rather than only browser language', () => {
  assert.match(main, /DB\.getSetting\('language', null\)/);
  assert.match(main, /const i18nReady = initI18n\(/);
});

test('the app waits for the initial locale load before mounting', () => {
  const init = main.indexOf('const i18nReady = initI18n(');
  const wait = main.indexOf('await i18nReady');
  const mount = main.indexOf('new App(');
  assert.ok(init >= 0, 'i18nReady is created');
  assert.ok(wait > init, 'the boot waits for the initial dictionary');
  assert.ok(mount > wait, 'the app mounts only after the wait');
});

test('initI18n returns the locale-loading promise', () => {
  assert.match(i18n, /export function initI18n\(initialLocale\) \{[\s\S]*?return init\(\{/);
});
