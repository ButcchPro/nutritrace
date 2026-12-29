import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { findExistingFood } from '../src/lib/trace-existing-food.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const trace = read('src/components/ai/Trace.svelte');
const log = read('src/lib/trace-food-log.js');
const aiChat = read('src/lib/aiChat.js');

test('a proposed food reuses an exact local name and brand match', () => {
  const foods = [
    { id: 7, name: 'Хлеб ржаной', brand: null, usage_count: 2, last_used_at: '2026-12-28' },
    { id: 8, name: 'Хлеб ржаной', brand: 'Дарница', usage_count: 99, last_used_at: '2026-12-29' },
    { id: 9, name: 'Хлеб ржаной', brand: null, usage_count: 1, last_used_at: '2026-12-29' },
  ];
  assert.equal(findExistingFood(foods, { name: '  ХЛЕБ   ржаной ', brand: '' }).id, 7);
  assert.equal(findExistingFood(foods, { name: 'Хлеб ржаной', brand: 'Дарница' }).id, 8);
  assert.equal(findExistingFood(foods, { name: 'Хлеб ржаной', brand: 'Другой' }), null);
});

test('deleted local foods are never reused and duplicates prefer the most used row', () => {
  const foods = [
    { id: 7, name: 'Хлеб ржаной', brand: null, usage_count: 2, last_used_at: '2026-12-28', deleted_at: '2026-12-29' },
    { id: 22, name: 'Хлеб ржаной', brand: null, usage_count: 1, last_used_at: '2026-12-29' },
  ];
  assert.equal(findExistingFood(foods, { name: 'Хлеб ржаной', brand: '' }).id, 22);
  assert.equal(findExistingFood(foods, { name: 'Хлеб ржаной', brand: '' }), findExistingFood(foods, { name: 'хлеб ржаной' }));
});

test('the food card reuses an existing local food and keeps the reviewed diary values', () => {
  assert.match(trace, /import \{ findExistingFood \} from '\.\.\/\.\.\/lib\/trace-existing-food\.js'/);
  assert.match(trace, /const existing = findExistingFood\(foods, p\);/);
  assert.match(trace, /if \(existing\) return existing;/);
  const commit = trace.slice(trace.indexOf('async function _commitFoodAndLog'));
  assert.match(commit.slice(0, 1200), /nutrition: p\.nutrition/);
});

test('log_food exposes candidate identifiers and handles them directly', () => {
  assert.match(log, /if \(source === 'local' && food\.id != null\) c\.food_id = food\.id;/);
  assert.match(log, /if \(source === 'off' && food\.barcode\) c\.barcode = food\.barcode;/);
  assert.match(log, /foodId, barcode, searchOnly = false/);
  assert.match(log, /const hit = localFoods\.find\(f => String\(f\.id\) === String\(foodId\)\);/);
  assert.match(log, /const localHit = localFoods\.find\(f => f\.barcode && String\(f\.barcode\) === code\);/);
  assert.match(log, /const existing = local\.find\(f => f\.barcode && chosen\.barcode && f\.barcode === chosen\.barcode\);/);
  assert.match(log, /Local candidates carry food_id, OFF candidates carry barcode, and USDA candidates carry fdc_id/);
  assert.match(aiChat, /food_id:\s*\{\s*type: 'number'/);
  assert.match(aiChat, /barcode:\s*\{\s*type: 'string'/);
  assert.match(trace, /foodId: args\?\.food_id, barcode: args\?\.barcode/);
  assert.match(trace, /If the user says a food is already in My Foods/);
});
