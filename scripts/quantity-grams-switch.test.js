import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validUnitsForFood } from '../src/lib/units.js';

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
  assert.match(foods, /allowedUnits=\{_promptAllowedUnits\} extraUnits=\{_promptValidAltUnits\}/);

  const pizza = { portion: 100, unit: 'g', nutrition_basis: 'g', alt_units: [{ abbr: 'serving', grams: 40 }] };
  const pizzaUnits = validUnitsForFood(pizza);
  assert.ok(pizzaUnits.has('g') && pizzaUnits.has('oz') && pizzaUnits.has('serving'));
  assert.ok(!pizzaUnits.has('ml') && !pizzaUnits.has('cup') && !pizzaUnits.has('slice'));

  const apple = { portion: 1, unit: 'piece', nutrition_basis: null, alt_units: [{ abbr: 'piece', grams: 167 }] };
  const appleUnits = validUnitsForFood(apple);
  assert.ok(appleUnits.has('piece') && appleUnits.has('g') && appleUnits.has('oz'));
  assert.ok(!appleUnits.has('serving') && !appleUnits.has('cup'));

  const noWeightPiece = { portion: 1, unit: 'piece', nutrition_basis: null, alt_units: [] };
  const noWeightUnits = validUnitsForFood(noWeightPiece);
  assert.ok(noWeightUnits.has('piece'));
  assert.ok(!noWeightUnits.has('g'));

  const beerMl = { portion: 100, unit: 'ml', nutrition_basis: 'ml' };
  const beerUnits = validUnitsForFood(beerMl);
  assert.ok(beerUnits.has('ml') && beerUnits.has('cup'));
  assert.ok(!beerUnits.has('g') && !beerUnits.has('serving'));
});
