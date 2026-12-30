import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const foods = read('server/routes/foods.js');
const meals = read('server/routes/meals.js');
const appConfig = read('server/routes/app-config.js');
const helpers = read('server/lib/diary-helpers.js');
const sharing = read('src/routes/settings/Sharing.svelte');
const foodsUi = read('src/routes/Foods.svelte');

test('foods GET returns every active library row, not only the caller\'s', () => {
  assert.match(foods, /router\.get\('\/', wrap\(\(req, res\) => \{[\s\S]*?if \(req\.query\.group === '1'\) return res\.json\(\[\]\);/);
  assert.match(foods, /SELECT \* FROM foods WHERE deleted_at IS NULL ORDER BY name ASC/);
  assert.doesNotMatch(foods.slice(foods.indexOf("router.get('/', wrap"), foods.indexOf("router.get('/:id'", foods.indexOf("router.get('/', wrap"))),
    /foods WHERE user_id = \?|FROM foods WHERE user_id/);
});

test('foods GET by id, PUT and DELETE are open to any account', () => {
  const get = foods.slice(foods.indexOf("router.get('/:id'"), foods.indexOf('// Issues #69'));
  assert.match(get, /SELECT \* FROM foods WHERE id = \? AND deleted_at IS NULL/);
  assert.doesNotMatch(get, /canRead|user_id !== u/);
  const put = foods.slice(foods.indexOf("router.put('/:id'"), foods.indexOf("router.post('/:id/used'"));
  const del = foods.slice(foods.indexOf("router.delete('/:id'"), foods.indexOf("router.patch('/:id/share'"));
  assert.doesNotMatch(put, /existing\.user_id !== u/);
  assert.doesNotMatch(del, /existing\.user_id !== u/);
  assert.doesNotMatch(foods.slice(foods.indexOf("router.post('/:id/used'"), foods.indexOf("router.delete('/:id'")), /canRead\(food, u\)/);
});

test('a food is deduplicated globally by barcode and copies do not create duplicates', () => {
  assert.match(foods, /const existing = db\.prepare\(\s*`SELECT \* FROM foods WHERE barcode = \? AND deleted_at IS NULL ORDER BY id ASC LIMIT 1`/);
  assert.doesNotMatch(foods, /const userClause = u != null/);
  const copy = foods.slice(foods.indexOf("router.post('/:id/copy'"), foods.indexOf('// ── POST /bulk-share'));
  assert.doesNotMatch(copy, /INSERT INTO foods|createFood/);
  assert.match(copy, /res\.json\(parse\(food\)\);/);
});

test('meals and recipes are the same shared library for every account', () => {
  const list = meals.slice(meals.indexOf("router.get('/', wrap"), meals.indexOf("router.get('/:id'"));
  assert.match(list, /if \(req\.query\.group === '1'\) return res\.json\(\[\]\)/);
  assert.match(list, /SELECT \* FROM meals WHERE is_recipe = \? AND deleted_at IS NULL ORDER BY name ASC/);
  assert.doesNotMatch(list, /user_id = \?|\.all\(isRecipe, u\)|sharingEnabled\(\)/);
  const get = meals.slice(meals.indexOf("router.get('/:id'"), meals.indexOf('// ── POST /'));
  assert.match(get, /SELECT \* FROM meals WHERE id = \? AND deleted_at IS NULL/);
  assert.doesNotMatch(get, /canRead|user_id !== u/);
  const put = meals.slice(meals.indexOf("router.put('/:id'"), meals.indexOf("router.post('/:id/used'"));
  const used = meals.slice(meals.indexOf("router.post('/:id/used'"), meals.indexOf("router.delete('/:id'"));
  const del = meals.slice(meals.indexOf("router.delete('/:id'"), meals.indexOf("router.patch('/:id/share'"));
  assert.doesNotMatch(put, /existing\.user_id !== u/);
  assert.doesNotMatch(used, /meal\.visibility === 'private'|canRead/);
  assert.doesNotMatch(del, /existing\.user_id !== u/);
  const copy = meals.slice(meals.indexOf("router.post('/:id/copy'"), meals.indexOf('function parse(row)'));
  assert.doesNotMatch(copy, /INSERT INTO meals/);
  assert.match(copy, /res\.json\(parse\(meal\)\);/);
});

test('diary hydration reads the shared library across accounts', () => {
  assert.doesNotMatch(helpers, /READABLE_FOOD|READABLE_MEAL|food_shares|meal_shares/);
  assert.match(helpers, /const foodScope = userId => \(\{ sql: '1', args: userId == null \? \{\} : \{ u: userId \} \}\);/);
  assert.match(helpers, /const mealScope = userId => \(\{ sql: '1', args: userId == null \? \{\} : \{ u: userId \} \}\);/);
});

test('legacy sharing status is retired for old cached clients', () => {
  assert.match(appConfig, /router\.get\('\/sharing', requireAuth, wrap\(\(req, res\) => \{[\s\S]*?res\.json\(\{ sharing_enabled: false, foods: 0, meals: 0, recipes: 0, shared_library: true \}\);/);
  assert.match(foodsUi, /\$: if \(searchSource === 'shared' && !_tabHasShared\) searchSource = 'local';/);
});

test('the sharing settings page explains the common library without controls', () => {
  assert.match(sharing, /shared_library_title/);
  assert.match(sharing, /shared_library_desc/);
  assert.match(sharing, /shared_library_label/);
  assert.doesNotMatch(sharing, /<Toggle|<select|bulk-share|defaultShareVisibility/);
  for (const file of ['en', 'ru']) {
    const j = JSON.parse(read(`src/i18n/${file}.json`));
    assert.equal(j.foods.sources.local, file === 'en' ? 'Library' : 'Библиотека');
    assert.match(j.foods.detail.delete_confirm_body, /everyone|всех/);
    assert.match(j.ui_foods.delete_dialog.message, /everyone|всех/);
    assert.equal(j.settings.sharing.section, file === 'en' ? 'Shared Library' : 'Общая библиотека');
  }
});
