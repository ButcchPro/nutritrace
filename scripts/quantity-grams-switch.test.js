import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validUnitsForFood, convertQuantity, quantityLabelKey } from '../src/lib/units.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const foods = read('src/routes/Foods.svelte');
const en = JSON.parse(read('src/i18n/en.json'));
const ru = JSON.parse(read('src/i18n/ru.json'));

test('a serving quick-pick converts back to an editable gram amount with one quantity field', () => {
  assert.match(foods, /\$: _promptServingGrams = \(\(\) => \{/);
  assert.match(foods, /function switchPromptToGrams\(\)/);
  assert.match(foods, /const grams = convertQuantity\(parseDecimal\(promptPortion\), promptUnit, 'g', promptFood\);/);
  assert.match(foods, /promptPortion = Math\.round\(grams \* 100\) \/ 100;/);
  assert.match(foods, /promptUnit = 'g';/);
  assert.match(foods, /\{#if _promptServingGrams && promptUnit !== 'g'\}/);
  assert.match(foods, /on:click=\{switchPromptToGrams\}/);
  assert.match(foods, /foods_deep\.switch_to_grams/);
  assert.equal(en.foods_deep.switch_to_grams, 'Enter in grams');
  assert.equal(ru.foods_deep.switch_to_grams, 'В граммах');
  assert.match(foods, /\$: _qtyLabelKey = quantityLabelKey\(promptUnit\);/);
  assert.match(foods, /function openQtyPrompt\(food\)/);
  assert.match(foods, /function onPromptUnitPicked\(e\)/);
  assert.doesNotMatch(foods, /promptServings|_qtyPromptServingsEl|_promptIsPer100/);
  assert.doesNotMatch(foods, /data-field="servings"/);
  assert.match(foods, /allowedUnits=\{_promptAllowedUnits\} extraUnits=\{_promptValidAltUnits\}/);
  assert.match(foods, /on:change=\{onPromptUnitPicked\}/);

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

test('unit changes convert the entered quantity and keep only matching input', () => {
  const egg = { portion: 1, unit: 'piece', nutrition_basis: null, alt_units: [{ abbr: 'piece', grams: 50 }] };
  assert.equal(convertQuantity(2, 'piece', 'g', egg), 100);
  assert.equal(convertQuantity(100, 'g', 'piece', egg), 2);
  assert.equal(convertQuantity(2, 'piece', 'piece', egg), 2);
  assert.equal(convertQuantity(50, 'g', 'oz', egg), 50 / 28.3495);

  const pizza = { portion: 100, unit: 'g', nutrition_basis: 'g', alt_units: [{ abbr: 'serving', grams: 40 }] };
  assert.equal(convertQuantity(100, 'g', 'serving', pizza), 2.5);
  assert.equal(convertQuantity(2, 'serving', 'g', pizza), 80);
  assert.equal(convertQuantity(100, 'g', 'ml', pizza), null, 'no density: volume must not be offered');
  assert.equal(convertQuantity(100, 'g', 'cup', pizza), null);

  const apple = { portion: 1, unit: 'piece', nutrition_basis: null, alt_units: [{ abbr: 'piece', grams: 167 }] };
  const appleLoggedGrams = { ...apple, unit: 'g' };
  assert.ok(Math.abs(convertQuantity(167, 'g', 'piece', appleLoggedGrams) - 1) < 1e-9);

  const noWeightPiece = { portion: 1, unit: 'piece', nutrition_basis: null, alt_units: [] };
  assert.equal(convertQuantity(1, 'piece', 'g', noWeightPiece), null);
  assert.equal(convertQuantity(1, 'g', 'piece', noWeightPiece), null);

  const beerMl = { portion: 100, unit: 'ml', nutrition_basis: 'ml' };
  assert.equal(convertQuantity(100, 'ml', 'g', beerMl), null);
  assert.equal(convertQuantity(100, 'ml', 'cup', beerMl), 100 / 236.588);

  assert.equal(quantityLabelKey('g'), 'foods_deep.quantity_g');
  assert.equal(quantityLabelKey('ml'), 'foods_deep.quantity_ml');
  assert.equal(quantityLabelKey('piece'), 'foods_deep.quantity_piece');
  assert.equal(quantityLabelKey('serving'), 'foods_deep.quantity_serving');
  assert.equal(quantityLabelKey('slice'), 'foods_deep.quantity');
});
