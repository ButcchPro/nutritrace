import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const foods = read('src/routes/Foods.svelte');
const en = JSON.parse(read('src/i18n/en.json'));
const ru = JSON.parse(read('src/i18n/ru.json'));

test('a serving quick-pick can be converted back to an editable gram amount', () => {
  assert.match(foods, /\$: _promptServingGrams = \(\(\) => \{/);
  assert.match(foods, /function switchPromptToGrams\(\)/);
  assert.match(foods, /promptPortion = Math\.round\(portion \* servings \* gramsPerUnit \* 100\) \/ 100;/);
  assert.match(foods, /promptUnit = 'g';/);
  assert.match(foods, /promptServings = 1;/);
  assert.match(foods, /\{#if _promptServingGrams && promptUnit !== 'g'\}/);
  assert.match(foods, /on:click=\{switchPromptToGrams\}/);
  assert.match(foods, /foods_deep\.switch_to_grams/);
  assert.equal(en.foods_deep.switch_to_grams, 'Enter in grams');
  assert.equal(ru.foods_deep.switch_to_grams, 'В граммах');
  assert.match(foods, /\$: _promptIsPer100 = _promptBasis === 'g' \|\| _promptBasis === 'ml';/);
  assert.match(foods, /\{#if !_promptIsPer100\}\s*<div>/);
  assert.match(foods, /data-field="servings"/);
});
