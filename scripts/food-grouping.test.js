import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  FOOD_CATEGORIES, MEAL_CATEGORIES, mergeCategories, categoryIcon, categoryOrder,
} from '../src/lib/library-categories.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const foods = read('src/routes/Foods.svelte');
const foodEditor = read('src/routes/FoodEditor.svelte');
const mealEditor = read('src/routes/MealEditor.svelte');
const api = read('src/lib/api.js');
const meals = read('server/routes/meals.js');
const db = read('server/db.js');

test('built-in categories cover food and meal groups without duplicate names', () => {
  for (const name of ['Напитки', 'Овощи, зелень и грибы', 'Гарниры', 'Добавки и витамины']) {
    assert.ok(FOOD_CATEGORIES.some(c => c.name === name), name);
  }
  for (const name of ['Завтраки', 'Супы', 'Основные блюда', 'Гарниры']) {
    assert.ok(MEAL_CATEGORIES.some(c => c.name === name), name);
  }
  assert.equal(new Set(FOOD_CATEGORIES.map(c => c.name)).size, FOOD_CATEGORIES.length);
  assert.equal(new Set(MEAL_CATEGORIES.map(c => c.name)).size, MEAL_CATEGORIES.length);
});

test('built-in and custom categories merge without duplicates, custom labels survive', () => {
  const merged = mergeCategories(FOOD_CATEGORIES, ['Напитки', { name: 'Домашнее', label: '🏠 Домашнее' }]);
  assert.equal(merged.filter(c => c.name === 'Напитки').length, 1);
  assert.equal(merged.find(c => c.name === 'Домашнее').label, '🏠 Домашнее');
  assert.equal(merged[0].name, 'Напитки');
  assert.equal(merged[0].label, '', 'built-in labels render the name once, not duplicated');
});

test('category order and icons are stable for both kinds of library items', () => {
  const foodsOrder = categoryOrder(0);
  const mealsOrder = categoryOrder(1);
  assert.ok(foodsOrder.get('Напитки') < foodsOrder.get('Овощи, зелень и грибы'));
  assert.ok(mealsOrder.get('Завтраки') < mealsOrder.get('Супы'));
  assert.equal(categoryIcon('Напитки'), 'local_cafe');
  assert.equal(categoryIcon('Неизвестная категория'), 'category');
});

test('the library list groups by category, puts favorites first and hides favorite duplicates', () => {
  assert.match(foods, /function _buildLibraryGroups\(items, tab\)/);
  assert.match(foods, /const favorites = items\.filter\(f => f\.favorite\);/);
  assert.match(foods, /if \(favorites\.length\) \{\s*sections\.push\(\{ key: FAVORITES_GROUP, icon: 'star', items: favorites \}\);/);
  assert.match(foods, /if \(f\.favorite\) continue;/);
  assert.match(foods, /const key = category \|\| UNCATEGORIZED_GROUP;/);
  assert.match(foods, /if \(a === UNCATEGORIZED_GROUP\) return 1;/);
  assert.match(foods, /let expandedGroups = new Set\(\);/);
  assert.match(foods, /if \(expandedGroups\.has\(group\.key\)\)/);
  assert.match(foods, /aria-expanded=\{expandedGroups\.has\(_group\.key\)\}/);
});

test('search and category filters stay flat; browsing uses groups', () => {
  assert.match(foods, /\$: _useGroupedList = \(searchSource === 'local' \|\| searchSource === 'all'\)\s*&& !search\.trim\(\) && !activeCategoryFilter && !manageMode;/);
  assert.match(foods, /\$: _renderEntries = \(\(\) => \{[\s\S]*?if \(!_useGroupedList\) \{[\s\S]*?const flat = \(search \|\| activeCategoryFilter\)[\s\S]*?\? filteredList/);
  assert.match(foods, /\$: _filterCategories = \(\(\) => \{[\s\S]*?for \(const item of \(_ownList \|\| \[\]\)\)[\s\S]*?const category = item\.categories && item\.categories\[0\];/);
});

test('editors show the built-in category choices and store one category', () => {
  assert.match(foodEditor, /import \{ FOOD_CATEGORIES, mergeCategories \} from '\.\.\/lib\/library-categories\.js';/);
  assert.match(foodEditor, /\$: availableCategories = mergeCategories\(FOOD_CATEGORIES, \$foodCategories\);/);
  assert.match(foodEditor, /food\.categories = \[name\];/);
  assert.match(mealEditor, /import \{ MEAL_CATEGORIES, mergeCategories \} from '\.\.\/lib\/library-categories\.js';/);
  assert.match(mealEditor, /\$: availableCategories = mergeCategories\(MEAL_CATEGORIES, \$foodCategories\);/);
  assert.match(mealEditor, /meal = \{ \.\.\.meal, categories: \[name\] \};/);
});

test('a meal category now persists through database, route and API mapping', () => {
  assert.match(db, /if \(!columnExists\('meals', 'category'\)\) \{[\s\S]*?ALTER TABLE meals ADD COLUMN category TEXT/);
  assert.match(meals, /const \{ name, nutrition, items, img_url, notes, is_recipe, portion, unit, servings, visibility, category, source_id,/);
  assert.match(meals, /const cat = 'category' in req\.body \? \(category \|\| null\) : existing\.category;/);
  assert.match(meals, /UPDATE meals SET name=\?, nutrition=\?, items=\?, img_url=\?, notes=\?, is_recipe=\?, portion=\?, unit=\?, servings=\?, visibility=\?, category=\?, favorite=\?/);
  assert.match(meals, /INSERT INTO meals \(user_id, name, nutrition, items, img_url, notes, is_recipe, portion, unit, servings, visibility, category, source_id,/);
  assert.match(api, /const \{ img_url, category, \.\.\.rest \} = row;\s*return \{ \.\.\.rest, imgUrl: resolveAssetUrl\(img_url\) \|\| '', categories: category \? \[category\] : \[\] \};/);
  assert.match(api, /category: \(categories && categories\[0\]\) \|\| category \|\| null,/);
});

test('group headings have both locale translations', () => {
  for (const file of ['en', 'ru']) {
    const j = JSON.parse(read(`src/i18n/${file}.json`));
    assert.ok(j.ui_foods.groups.favorites);
    assert.ok(j.ui_foods.groups.uncategorized);
  }
});
