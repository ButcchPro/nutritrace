import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const diary = read('src/routes/Diary.svelte');
const en = JSON.parse(read('src/i18n/en.json'));
const ru = JSON.parse(read('src/i18n/ru.json'));

test('editing a diary entry exposes an explicit delete action', () => {
  assert.match(diary, /async function deleteFromEditSheet\(\)/);
  assert.match(diary, /confirmDelete\(item\._i\)/);
  assert.equal((diary.match(/on:click=\{deleteFromEditSheet\}/g) || []).length, 2);
  assert.equal((diary.match(/\{#if !_editChildContext && editItem\._i != null\}/g) || []).length, 2);
  assert.match(diary, /ui_diary\.actions\.delete_item/);
  assert.equal(en.ui_diary.actions.delete_item, 'Delete entry');
  assert.equal(ru.ui_diary.actions.delete_item, 'Удалить запись');
});
