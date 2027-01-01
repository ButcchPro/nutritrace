import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const diary = read('src/routes/Diary.svelte');
const activitySheet = read('src/components/diary/AddActivitySheet.svelte');
const fasting = read('src/components/diary/FastingWidget.svelte');
const goals = read('src/routes/Goals.svelte');
const trace = read('src/components/ai/Trace.svelte');
const traceButton = read('src/components/ai/TraceBentoButton.svelte');
const foods = read('src/routes/Foods.svelte');
const en = JSON.parse(read('src/i18n/en.json'));
const ru = JSON.parse(read('src/i18n/ru.json'));

test('activity delete is reachable from the edit sheet and the row action menu', () => {
  assert.match(activitySheet, /dispatch\('delete', \{ activity: entry \}\)/);
  assert.match(diary, /function onActivityDeleteFromSheet\(e\)/);
  assert.match(diary, /on:delete=\{onActivityDeleteFromSheet\}/);
  assert.match(diary, /on:click\|stopPropagation=\{\(\) => openActivityActionSheet\(a\)\}/);
});

test('custom fasting presets have a visible delete button', () => {
  assert.match(fasting, /async function _confirmRemoveCustomPreset\(p, idx\)/);
  assert.match(fasting, /class="fast-preset-remove"/);
  assert.match(fasting, /on:click=\{\(e\) => \{ e\.stopPropagation\(\); _confirmRemoveCustomPreset\(p, i\); \}\}/);
});

test('kilojoule goals use the canonical calories key for delete visibility', () => {
  assert.match(goals, /\{#if \$goals\[_goalStorageId\(editStat\?\.id\)\]\}/);
  assert.doesNotMatch(goals, /\{#if \$goals\[editStat\?\.id\]\}/);
});

test('Smart Log has a visible entry point and hold-to-record is not gated by the orphaned setting', () => {
  assert.match(trace, /function openSmartLog\(mode = 'text'\)/);
  assert.match(trace, /on:click=\{\(\) => openSmartLog\('text'\)\}/);
  assert.match(trace, /openMode=\{smartLogOpenMode\}/);
  assert.match(trace, /smartLogOpenMode === 'preParsed' \? smartLogPreParsed : true/);
  assert.doesNotMatch(traceButton, /quickLogEnabled/);
  assert.doesNotMatch(trace, /\$quickLogEnabled/);
});

test('Foods and diary rows expose visible action buttons, with translations', () => {
  assert.ok((foods.match(/class="btn-icon item-more-btn"/g) || []).length >= 3);
  assert.ok((diary.match(/class="btn-icon item-more-btn"/g) || []).length >= 4);
  assert.equal(en.common.more_actions, 'More actions');
  assert.equal(ru.common.more_actions, 'Действия');
});
