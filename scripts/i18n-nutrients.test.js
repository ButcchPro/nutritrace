import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NUTRIMENTS } from '../src/lib/nutrition.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const en = JSON.parse(read('src/i18n/en.json'));
const ru = JSON.parse(read('src/i18n/ru.json'));

test('every built-in nutrient has English and Russian display labels', () => {
  for (const n of NUTRIMENTS) {
    assert.equal(typeof en.nutriments?.[n.id], 'string', `en label missing for ${n.id}`);
    assert.equal(typeof ru.nutriments?.[n.id], 'string', `ru label missing for ${n.id}`);
    assert.ok(ru.nutriments[n.id].trim().length > 0, `empty ru label for ${n.id}`);
  }
});

test('the nutrient label namespace does not contain unknown built-in ids', () => {
  const ids = new Set(NUTRIMENTS.map(n => n.id));
  for (const id of Object.keys(ru.nutriments || {})) {
    assert.ok(ids.has(id), `unknown nutrient label key: ${id}`);
  }
});
