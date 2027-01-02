import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const foods = read('src/routes/Foods.svelte');
const diary = read('src/routes/Diary.svelte');

test('multi-food add uses one unit-aware quantity field per item and valid units only', () => {
  const sheet = foods.slice(
    foods.indexOf('<!-- Multi-item portion sheet -->'),
    foods.indexOf('<!-- Phase 2 of NutritionFactsBox rollout'),
  );
  assert.equal((sheet.match(/data-field="portion"/g) || []).length, 1);
  assert.doesNotMatch(sheet, /data-field="servings"|item\.servings|foods_deep\.serving_size|foods_deep\.servings/);
  assert.match(sheet, /\{\$_\(quantityLabelKey\(item\.unit\)\)\}/);
  assert.match(sheet, /allowedUnits=\{_itemUnits\} extraUnits=\{_itemExtraUnits\}/);
  assert.match(sheet, /on:change=\{\(e\) => changeMultiUnit\(i, e\)\}/);
  assert.match(foods, /function changeMultiUnit\(index, e\)[\s\S]*?convertQuantity\(parseDecimal\(item\.portion\), prev, next, item\.food\)/);
  const confirm = foods.slice(
    foods.indexOf('async function confirmMultiPortionSheet'),
    foods.indexOf('async function confirmQtyPrompt'),
  );
  assert.match(confirm, /_addFoodToDiaryNoNav\(food, 1\);/);
  assert.doesNotMatch(confirm, /item\.servings|parseDecimal\(item\.servings\)/);
});

test('diary edit uses one unit-aware quantity field and preserves totals when normalizing', () => {
  const sheet = diary.slice(diary.indexOf('<!-- Edit item sheet -->'));
  assert.equal((sheet.match(/data-field="portion"/g) || []).length, 1);
  assert.doesNotMatch(sheet, /data-field="servings"|editQuantity/);
  assert.match(sheet, /\{\$_\(_editLabelKey\)\}/);
  assert.match(sheet, /allowedUnits=\{_editAllowedUnits\} extraUnits=\{_editValidAltUnits\}/);
  assert.match(sheet, /on:change=\{onEditUnitPicked\}/);
  assert.match(sheet, /parseDecimal\(editPortion\) \|\| parseFloat\(editItem\?\.portion\) \|\| 100/);

  const save = diary.slice(
    diary.indexOf('async function saveEditItem'),
    diary.indexOf('$: meals = '),
  );
  assert.match(save, /quantity:\s+1,/);
  assert.doesNotMatch(save, /editQuantity/);
  assert.match(diary, /\$: _editAllowedUnits = editItem \? validUnitsForFood\(editItem\) : new Set\(\);/);
  assert.match(diary, /function onEditUnitPicked\(e\)[\s\S]*?convertQuantity\(parseDecimal\(editPortion\), prev, next, editItem\)/);
  assert.match(diary, /editPortion\s+= Math\.round\(basePortion \* \(parseFloat\(item\.quantity\) \|\| 1\) \* 100\) \/ 100;/);
  assert.match(diary, /return Nutrition\.calculate\(\{ \.\.\.editItem, nutrition: scaledNutrition, quantity: 1 \}\);/);
});
