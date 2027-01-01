import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const foods = read('src/routes/Foods.svelte');
const detail = read('src/components/ui/FoodDetailSheet.svelte');

test('an unsaved scanned product offers saving to Foods from the detail card', () => {
  assert.match(detail, /export let onSaveToFoods = null;/);
  const canSave = detail.match(/\$: _canSaveToFoods = [\s\S]*?;/)?.[0] || '';
  assert.match(canSave, /!!onSaveToFoods && !!_displayFood && !_isComposite/);
  assert.doesNotMatch(canSave, /offStatus/, 'saving to Foods stays available for products without as-sold values');
  assert.match(detail, /async function onSaveToFoodsTap\(\)/);
  assert.match(detail, /const saved = await onSaveToFoods\(_displayFood\);/);
  assert.equal((detail.match(/on:click=\{onSaveToFoodsTap\}/g) || []).length, 2);
  assert.ok((detail.match(/ui_foods\.actions\.save_to_my_foods/g) || []).length >= 4);
});

test('saving a scanned or searched external product adds it to Foods without logging a diary entry', () => {
  assert.match(foods, /async function saveExternalFoodToFoods\(food\)/);
  assert.match(foods, /const \{ id: _drop, \.\.\.rest \} = food;/);
  assert.match(foods, /const saved = await NtApi\.createFood\(\{ \.\.\.rest, created_at: food\.dateTime \|\| new Date\(\)\.toISOString\(\) \}\);/);
  assert.match(foods, /showSuccess\(\$_\('ui_foods\.toast\.saved_to_my_foods'\)\);/);
  assert.match(foods, /async function onDetailSaveToFoods\(food\)/);
  assert.match(foods, /if \(detailSheetFood\) detailSheetFood = saved;/);
  assert.match(foods, /if \(_paneFood\) _paneFood = saved;/);
  assert.equal((foods.match(/onSaveToFoods=\{activeTab === 0 \? onDetailSaveToFoods : null\}/g) || []).length, 2);
  const saveHelper = foods.slice(foods.indexOf('async function saveExternalFoodToFoods'), foods.indexOf('async function onDetailSaveToFoods'));
  assert.ok(saveHelper.length > 0);
  assert.doesNotMatch(saveHelper, /addDiaryItem/, 'saving to Foods must not write to the diary');
});
