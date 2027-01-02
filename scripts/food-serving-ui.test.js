import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const facts = read('src/components/ui/NutritionFactsBox.svelte');
const detail = read('src/components/ui/FoodDetailSheet.svelte');
const foods = read('src/routes/Foods.svelte');
const en = JSON.parse(read('src/i18n/en.json'));
const ru = JSON.parse(read('src/i18n/ru.json'));

test('the food list shows one basis label for weight and volume foods', () => {
  assert.match(foods, /\{#if food\.unit === 'g' \|\| food\.unit === 'ml'\}\s*\{\$_\(['"]ui_foods\.list\.per_100['"]/);
  const massBranch = foods.match(/\{#if food\.unit === 'g' \|\| food\.unit === 'ml'\}([\s\S]*?)\{:else\}/);
  assert.ok(massBranch, 'weight/volume list branch exists');
  assert.match(massBranch[1], /ui_foods\.list\.per_100/);
  assert.doesNotMatch(massBranch[1], /amountAndUnit|food\.nutrition_basis/);
});

test('nutrition facts renders a per-100 basis once instead of serving size plus amount per serving', () => {
  assert.match(facts, /export let nutritionBasis = '';/);
  assert.match(facts, /\$: isPer100 = nutritionBasis === 'g' \|\| nutritionBasis === 'ml';/);
  assert.match(facts, /\{#if isPer100\}\s*<div class="serving-line">\s*<strong>\{\$_\(['"]nutrition_facts\.per_100['"]/);
  assert.match(facts, /\{#if !isPer100\}\s*<div class="amount-label">/);
  assert.match(detail, /\$: _basis = _displayFood/);
  assert.equal((detail.match(/nutritionBasis=\{_basis \|\| ''\}/g) || []).length, 2);
});

test('the quantity field uses a unit-aware label and fallback basis', () => {
  assert.match(foods, /\$: _qtyLabelKey = quantityLabelKey\(promptUnit\);/);
  assert.match(foods, /import \{[^}]*quantityLabelKey[^}]*\} from '\.\.\/lib\/units\.js'/);
  assert.match(foods, /\$: _promptBasis = promptFood/);
  assert.match(foods, /promptFood\.unit === 'g' \|\| promptFood\.unit === 'ml'/);
  assert.match(foods, /\{\$_\(_qtyLabelKey\)\}/);
  assert.match(foods, /\{ values: \{ basis: _promptBasis \} \}/);
});

test('the serving labels exist in both locales', () => {
  for (const [lang, dict] of [['en', en], ['ru', ru]]) {
    for (const key of ['quantity', 'quantity_g', 'quantity_ml', 'quantity_piece', 'quantity_serving']) {
      assert.equal(typeof dict.foods_deep[key], 'string', `${lang} foods_deep.${key}`);
    }
    assert.equal(typeof dict.nutrition_facts.per_100, 'string', `${lang} nutrition_facts.per_100`);
  }
});
