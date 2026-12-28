import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { IntlMessageFormat } = require('intl-messageformat');
const { parse } = require('@formatjs/icu-messageformat-parser');

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

function flatten(obj, prefix = '') {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? flatten(value, path)
      : [[path, value]];
  });
}

function placeholders(message) {
  const found = new Set();
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (['argument', 'plural', 'select', 'selectordinal', 'number', 'date', 'time'].includes(node.type)
      && typeof node.value === 'string') {
      found.add(node.value);
    }
    if (Array.isArray(node.options)) {
      for (const option of node.options) visit(option.value);
    }
    if (node.value && typeof node.value === 'object') visit(node.value);
    if (Array.isArray(node.children)) {
      for (const child of node.children) visit(child);
    }
  };
  visit(parse(message, { ignoreTag: true }));
  return [...found].sort();
}

const en = Object.fromEntries(flatten(JSON.parse(read('src/i18n/en.json'))));
const ru = Object.fromEntries(flatten(JSON.parse(read('src/i18n/ru.json'))));

for (const [locale, messages] of [['en', en], ['ru', ru]]) {
  test(`${locale}: every message is valid ICU syntax`, () => {
    const errors = [];
    for (const [key, value] of Object.entries(messages)) {
      if (typeof value !== 'string') continue;
      try {
        new IntlMessageFormat(value, locale, undefined, { ignoreTag: true });
      } catch (error) {
        errors.push(`${key}: ${error.message}`);
      }
    }
    assert.deepEqual(errors, []);
  });
}

test('Russian messages use the same placeholders as English', () => {
  const errors = [];
  for (const [key, value] of Object.entries(en)) {
    if (typeof value !== 'string' || typeof ru[key] !== 'string') continue;
    let expected;
    let actual;
    try {
      expected = placeholders(value);
      actual = placeholders(ru[key]);
    } catch (error) {
      errors.push(`${key}: ${error.message}`);
      continue;
    }
    if (expected.join('|') !== actual.join('|')) {
      errors.push(`${key}: en=[${expected.join(',')}] ru=[${actual.join(',')}]`);
    }
  }
  assert.deepEqual(errors, []);
});
