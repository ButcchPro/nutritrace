import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { normalizeFoodBasis } from '../src/lib/food-basis.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('gram foods normalize to 100 g and keep the same energy per gram', () => {
  const out = normalizeFoodBasis({ name: 'Сыр', portion: 50, unit: 'g', nutrition: { calories: 196, proteins: 12.5 } });
  assert.equal(out.portion, 100);
  assert.equal(out.unit, 'g');
  assert.equal(out.nutrition.calories, 392);
  assert.equal(out.nutrition.proteins, 25);
  const already = normalizeFoodBasis({ name: 'Хлеб', portion: 100, unit: 'g', nutrition: { calories: 259 } });
  assert.equal(already.portion, 100);
  assert.equal(already.nutrition.calories, 259);
});

test('millilitres use a 100 ml basis and other units use one portion', () => {
  const ml = normalizeFoodBasis({ name: 'Молоко', portion: 250, unit: 'ml', nutrition: { calories: 100 } });
  assert.equal(ml.portion, 100);
  assert.equal(ml.nutrition.calories, 40);
  const portion = normalizeFoodBasis({ name: 'Сыр', portion: 2, unit: 'serving', nutrition: { calories: 196 } });
  assert.equal(portion.portion, 1);
  assert.equal(portion.unit, 'serving');
  assert.equal(portion.nutrition.calories, 98);
  const one = normalizeFoodBasis({ name: 'Капсула', portion: 1, unit: 'piece', nutrition: { calories: 10 } });
  assert.equal(one.portion, 1);
  assert.equal(one.nutrition.calories, 10);
});

test('the AI card and the food editor both save on the normalized basis', () => {
  const trace = read('src/components/ai/Trace.svelte');
  const editor = read('src/routes/FoodEditor.svelte');
  const aiChat = read('src/lib/aiChat.js');
  assert.match(trace, /import \{ normalizeFoodBasis, MASS_VOLUME_UNITS \}/);
  assert.match(trace, /const normalized = normalizeFoodBasis\(/);
  assert.match(trace, /normalized\.alt_units = \[\{ abbr: normalized\.unit, grams: servingGrams \/ originalPortion \}\]/);
  assert.match(editor, /import \{ normalizeFoodBasis \}/);
  assert.match(editor, /const item = normalizeFoodBasis\(\{ \.\.\.food, nutrition: _nutrition \}\);/);
  assert.match(aiChat, /FOOD BASIS RULE/);
  assert.match(aiChat, /serving_grams:\s*\{ type: 'number'/);
  assert.match(trace, /Food basis rule:/);
});

test('the serving unit exists in the picker catalog and both source locales', () => {
  const units = read('src/lib/units.js');
  const en = JSON.parse(read('src/i18n/en.json'));
  const ru = JSON.parse(read('src/i18n/ru.json'));
  assert.match(units, /abbr: 'serving'/);
  assert.equal(en.ui_misc.units.names.serving, 'serving');
  assert.equal(ru.ui_misc.units.names.serving, 'порция');
});
