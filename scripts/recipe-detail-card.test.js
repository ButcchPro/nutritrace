import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const foods = read('src/routes/Foods.svelte');
const detail = read('src/components/ui/FoodDetailSheet.svelte');
const en = JSON.parse(read('src/i18n/en.json'));
const ru = JSON.parse(read('src/i18n/ru.json'));

test('recipes and meals open the same read-only preview instead of the editor', () => {
  const start = foods.indexOf('async function pickFood(');
  const nonPickStart = foods.indexOf('if (!pickMode) {', start);
  const nonPickEnd = foods.indexOf('// If item is from another user\'s catalogue', nonPickStart);
  const body = foods.slice(nonPickStart, nonPickEnd);
  assert.ok(nonPickStart > 0 && nonPickEnd > nonPickStart);
  assert.match(body, /detailSheetFood = food;/);
  assert.match(body, /_foodsPaneMode/);
  assert.doesNotMatch(body, /openMealEditor/);
});

test('the recipe/meal preview shows composition and full nutrition', () => {
  assert.match(detail, /\$: _recipeItems = Array\.isArray\(_displayFood\?\.items\)/);
  assert.match(detail, /\$: _isComposite =/);
  assert.match(detail, /\$: servingDescription = _displayFood/);
  assert.match(detail, /foods\.detail\.one_serving/);
  assert.match(detail, /foods\.detail\.one_meal/);
  assert.match(detail, /\$: _basis = _displayFood && !_isComposite/);
  assert.match(detail, /forceShowAll=\{_isComposite\}/);
  assert.equal((detail.match(/forceShowAll=\{_isComposite\}/g) || []).length, 2);
  assert.equal((detail.match(/class="composition"/g) || []).length, 2);
  assert.match(detail, /foods\.detail\.ingredients_title/);
  assert.match(detail, /foods\.detail\.servings_count/);
  assert.match(detail, /foods\.detail\.serving_weight/);
});

test('editing and deleting composites use their own library endpoints and copy', () => {
  assert.match(detail, /if \(composite\) await NtApi\.deleteMeal\(_displayFood\.id\);/);
  assert.match(detail, /else await NtApi\.deleteFood\(_displayFood\.id\);/);
  assert.match(detail, /delete_recipe_confirm_title/);
  assert.match(detail, /delete_meal_confirm_title/);
  assert.match(detail, /delete_composite_confirm_body/);
  assert.match(detail, /deleted_recipe/);
  assert.match(detail, /deleted_meal/);
});

test('adding a meal from the preview expands ingredients before any quantity prompt', () => {
  const start = foods.indexOf('async function onDetailAddToDiary(');
  const end = foods.indexOf('function openMealEditor(', start);
  const body = foods.slice(start, end);
  const expandAt = body.indexOf('await _expandMealToDiary(food);');
  const promptAt = body.indexOf('if ($diaryPromptQuantity)');
  assert.ok(expandAt > 0 && promptAt > expandAt, 'meal expansion happens before the quantity prompt');
  assert.match(body.slice(0, promptAt), /activeTab === 1 && Array\.isArray\(food\.items\)/);
});

test('composite detail labels exist in both locales', () => {
  for (const [lang, dict] of [['en', en], ['ru', ru]]) {
    for (const key of [
      'one_serving', 'one_meal', 'ingredients_title', 'servings_count',
      'serving_weight', 'delete_recipe_confirm_title', 'delete_meal_confirm_title',
      'delete_composite_confirm_body', 'deleted_recipe', 'deleted_meal',
    ]) {
      assert.equal(typeof dict.foods.detail[key], 'string', `${lang} foods.detail.${key}`);
    }
  }
});
