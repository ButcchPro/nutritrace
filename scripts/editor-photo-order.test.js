import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const foodEditor = read('src/routes/FoodEditor.svelte');
const mealEditor = read('src/routes/MealEditor.svelte');

test('photo cards sit below the main card in both editors', () => {
  const foodBasic = foodEditor.indexOf("{$_('food_editor.card_basic')}");
  const foodPhoto = foodEditor.indexOf("{$_('food_editor.card_photo')}");
  const foodCategories = foodEditor.indexOf("{$_('food_editor.card_categories')}");
  assert.ok(foodBasic >= 0 && foodPhoto >= 0 && foodCategories >= 0, 'food editor card markers exist');
  assert.ok(foodBasic < foodPhoto, 'FoodEditor: photo follows Basic info');
  assert.ok(foodPhoto < foodCategories, 'FoodEditor: photo stays before Categories');

  const mealName = mealEditor.indexOf("{$_('ui_food_editor.field.name_required')}");
  const mealPhoto = mealEditor.indexOf("{$_('meal_editor.card_photo')}");
  const mealCategories = mealEditor.indexOf("{$_('meal_editor.card_categories')}");
  assert.ok(mealName >= 0 && mealPhoto >= 0 && mealCategories >= 0, 'meal editor card markers exist');
  assert.ok(mealName < mealPhoto, 'MealEditor: photo follows the name card');
  assert.ok(mealPhoto < mealCategories, 'MealEditor: photo stays before Categories');
});
