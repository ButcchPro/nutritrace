import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const html = read('public/offline.html');

test('the offline page has a Russian branch selected from the saved app language', () => {
  assert.match(html, /localStorage\.getItem\('wl:userId'\)/);
  assert.ok(html.includes('/(^|_)language$/.test(key)'));
  assert.match(html, /language\.toLowerCase\(\)\.indexOf\('ru'\) !== 0/);
  assert.match(html, /Нет связи с сервером/);
  assert.match(html, /Попробовать снова/);
});

test('the offline page keeps an English fallback for non-Russian users', () => {
  assert.match(html, /Can't reach your server/);
  assert.match(html, /Try again/);
  assert.match(html, /Trace Every Bite/);
});

test('the inline offline-page script is syntactically valid', () => {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, 'inline script is present');
  assert.doesNotThrow(() => new Function(script));
});
