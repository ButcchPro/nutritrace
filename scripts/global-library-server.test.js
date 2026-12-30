/**
 * One shared Foods library: every account sees, edits and deletes the same
 * foods, meals and recipes. This uses the real Express routes on a scratch
 * SQLite database, with two authenticated users and no other app stack.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import test from 'node:test';

let db = null, dir = null, server = null, base = '', who = null, skip = null;
try {
  const requireServer = createRequire(new URL('../server/package.json', import.meta.url));
  requireServer('better-sqlite3');
  const express = requireServer('express');
  dir = mkdtempSync(join(tmpdir(), 'nt-global-library-'));
  process.env.DB_PATH = join(dir, 'test.db');
  db = (await import('../server/db.js')).default;
  const foodsRouter = (await import('../server/routes/foods.js')).default;
  const mealsRouter = (await import('../server/routes/meals.js')).default;
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    if (who) req.user = { id: who, username: 'tester', role: 'user' };
    next();
  });
  app.use('/api/foods', foodsRouter);
  app.use('/api/meals', mealsRouter);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
} catch (e) {
  skip = 'server dependencies are not installed: ' + (e?.message || e);
}

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  try { db?.close(); } catch {}
  if (dir) rmSync(dir, { recursive: true, force: true });
});

async function call(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}

test('foods, meals and recipes are one shared editable library across accounts', async (t) => {
  if (!db) return t.skip(skip);

  const user = (name) => Number(db.prepare(
    'INSERT INTO users (username, password_hash) VALUES (?, ?)'
  ).run(name, 'x').lastInsertRowid);
  const alice = user('alice-shared-library');
  const bob = user('bob-shared-library');

  // Alice creates one food, one meal and one recipe.
  who = alice;
  const food = await call('POST', '/api/foods', {
    name: 'Shared Oats', brand: 'Library', nutrition: { calories: 380 },
    portion: 100, unit: 'g', barcode: 'TEST-SHARED-1',
  });
  assert.equal(food.status, 201);
  const foodId = food.data.id;
  const meal = await call('POST', '/api/meals', {
    name: 'Shared Meal', nutrition: { calories: 380 },
    items: [{ name: 'Shared Oats' }], is_recipe: false, category: 'Основные блюда',
  });
  assert.equal(meal.status, 201);
  const mealId = meal.data.id;
  const recipe = await call('POST', '/api/meals', {
    name: 'Shared Recipe', nutrition: { calories: 380 },
    items: [{ name: 'Shared Oats' }], is_recipe: true, category: 'Выпечка',
  });
  assert.equal(recipe.status, 201);
  const recipeId = recipe.data.id;

  // Bob sees the same three records in his own library list.
  who = bob;
  const foodsForBob = await call('GET', '/api/foods');
  assert.equal(foodsForBob.status, 200);
  assert.deepEqual(foodsForBob.data.map(f => f.name), ['Shared Oats']);
  const mealsForBob = await call('GET', '/api/meals');
  assert.equal(mealsForBob.status, 200);
  assert.deepEqual(mealsForBob.data.map(m => m.name), ['Shared Meal']);
  assert.equal(mealsForBob.data[0].category, 'Основные блюда');
  const recipesForBob = await call('GET', '/api/meals?recipes=1');
  assert.equal(recipesForBob.status, 200);
  assert.deepEqual(recipesForBob.data.map(r => r.name), ['Shared Recipe']);
  assert.equal(recipesForBob.data[0].category, 'Выпечка');
  const groupFoods = await call('GET', '/api/foods?group=1');
  assert.deepEqual(groupFoods.data, [], 'legacy From Others view is empty');

  // A duplicate barcode from another account returns the same shared row.
  const duplicate = await call('POST', '/api/foods', {
    name: 'Attempted duplicate', nutrition: { calories: 1 },
    portion: 100, unit: 'g', barcode: 'TEST-SHARED-1',
  });
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.data.id, foodId);
  assert.equal((await call('GET', '/api/foods')).data.length, 1);

  // Copy is a compatibility no-op and never adds a row.
  const copiedFood = await call('POST', `/api/foods/${foodId}/copy`);
  assert.equal(copiedFood.status, 200);
  assert.equal(copiedFood.data.id, foodId);
  const copiedRecipe = await call('POST', `/api/meals/${recipeId}/copy`);
  assert.equal(copiedRecipe.status, 200);
  assert.equal(copiedRecipe.data.id, recipeId);
  assert.equal((await call('GET', '/api/meals?recipes=1')).data.length, 1);

  // Bob edits Alice's records; Alice immediately reads Bob's edits.
  const editedFood = await call('PUT', `/api/foods/${foodId}`, { name: 'Shared Oats — Bob edit' });
  assert.equal(editedFood.status, 200);
  const editedMeal = await call('PUT', `/api/meals/${mealId}`, { name: 'Shared Meal — Bob edit', category: 'Завтраки' });
  assert.equal(editedMeal.status, 200);
  assert.equal(editedMeal.data.category, 'Завтраки');

  who = alice;
  assert.equal((await call('GET', '/api/foods')).data[0].name, 'Shared Oats — Bob edit');
  assert.equal((await call('GET', '/api/meals')).data[0].name, 'Shared Meal — Bob edit');
  assert.equal((await call('GET', '/api/meals')).data[0].category, 'Завтраки');

  // Bob deletes the recipe and then the food; Alice sees both disappear.
  who = bob;
  assert.equal((await call('DELETE', `/api/meals/${recipeId}`)).status, 200);
  assert.equal((await call('GET', `/api/meals?recipes=1`)).data.length, 0);
  assert.equal((await call('DELETE', `/api/foods/${foodId}`)).status, 200);

  who = alice;
  assert.equal((await call('GET', '/api/meals?recipes=1')).data.length, 0);
  assert.equal((await call('GET', `/api/meals/${recipeId}`)).status, 404);
  assert.equal((await call('GET', '/api/foods')).data.length, 0);
  assert.equal((await call('GET', `/api/foods/${foodId}`)).status, 404);
});
