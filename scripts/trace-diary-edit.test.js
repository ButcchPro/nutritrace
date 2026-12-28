import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const aiChat = read('src/lib/aiChat.js');
const trace = read('src/components/ai/Trace.svelte');
const mod = read('src/lib/trace-diary-edit.js');

test('delete_diary_item and edit_diary_item schemas require uuid and expose the edit fields', () => {
  assert.match(aiChat, /name: 'delete_diary_item'[\s\S]*?required: \['uuid'\]/);
  const start = aiChat.indexOf("name: 'edit_diary_item'");
  assert.ok(start > 0);
  const block = aiChat.slice(start, aiChat.indexOf("required: ['uuid']", start));
  for (const field of ['name: {', 'portion: {', 'unit: {', 'quantity: {', 'meal: {', 'notes: {', 'calories: {']) {
    assert.ok(block.includes(field), `edit_diary_item lacks ${field}`);
  }
  assert.match(aiChat, /Each meal item carries a uuid for delete_diary_item or edit_diary_item/);
});

test('Trace exposes item uuid/type in get_diary and delegates delete/edit tools', () => {
  assert.match(trace, /uuid: it\.uuid,/);
  assert.match(trace, /type: it\.type === 'quick_calories' \? 'quick_calories' : 'food'/);
  assert.match(trace, /case 'delete_diary_item'[\s\S]*?deleteDiaryItemTool\(/);
  assert.match(trace, /case 'edit_diary_item'[\s\S]*?editDiaryItemTool\(/);
});

test('Trace prompt tells the model to use the new tools for duplicate entries', () => {
  assert.match(trace, /EDITING OR DELETING A DIARY ENTRY/);
  assert.match(trace, /delete_diary_item/);
  assert.match(trace, /edit_diary_item/);
});

test('the diary-edit module confirms, tombstones deletes, rescales portions and keeps quick calories safe', () => {
  assert.ok((mod.match(/confirmDialog\(/g) || []).length >= 2, 'one confirmation per tool');
  assert.match(mod, /confirmText: 'Delete'/);
  assert.match(mod, /confirmText: 'Save'/);
  assert.match(mod, /deleted_uuids: \{ items: deletedUuids, water: \[\] \}/);
  assert.match(mod, /buildDiaryWritePayload\(/);
  assert.match(mod, /scaleFactor\(oldP, oldU, nextP, nextU, item\)/);
  assert.match(mod, /scaleNutrition\(updated\.nutrition, factor\)/);
  assert.match(mod, /cancelled: true/);
  assert.match(mod, /Only a Quick Calories entry can set calories directly/);
  assert.match(mod, /Quick Calories entry: it has no portion or unit/);
});
