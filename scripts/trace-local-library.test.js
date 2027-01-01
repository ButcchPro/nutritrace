import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS } from '../src/lib/aiChat.js';
import {
  mergeLocalCandidates,
  savedMealCandidate,
  searchSavedMeals,
} from '../src/lib/trace-local-library.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const log = read('src/lib/trace-food-log.js');
const trace = read('src/components/ai/Trace.svelte');
const tool = (name) => TOOLS.find((t) => t.name === name);

const completeNutrition = {
  calories: 350, proteins: 20, carbohydrates: 40, fat: 10,
  fiber: 5, sugars: 4, 'saturated-fat': 3, sodium: 400,
};

test('saved Meals and Recipes become local library candidates with meal ids', () => {
  const meals = [{ id: 11, name: 'Мой завтрак', nutrition: completeNutrition, items: [] }];
  const recipes = [{ id: 22, name: 'Crème brûlée', nutrition: completeNutrition, items: [], servings: 4 }];
  const mealsFound = searchSavedMeals('завтрак', meals, recipes);
  assert.equal(mealsFound.length, 1);
  const meal = mealsFound[0];
  assert.equal(meal.source, 'meal');
  assert.equal(meal.kind, 'meal');
  assert.equal(meal.meal_id, 11);
  assert.equal(meal.calories, 350);
  assert.equal(meal.nutrition_summary.proteins, 20);
  assert.equal(meal.nutrition_coverage.level, 'complete');

  const recipesFound = searchSavedMeals('creme brulee', meals, recipes);
  assert.equal(recipesFound.length, 1);
  assert.equal(recipesFound[0].source, 'recipe');
  assert.equal(recipesFound[0].meal_id, 22);
  assert.equal(recipesFound[0].servings, 4);
});

test('saved meal nutrition falls back to ingredient rows and merge prefers exact local matches', () => {
  const fallback = savedMealCandidate({
    id: 33,
    name: 'Обед',
    items: [{ quantity: 2, nutrition: { calories: 100, proteins: 5 } }],
  }, 'meal');
  assert.equal(fallback.calories, 200);
  assert.equal(fallback.nutrition_summary.proteins, 10);

  const foods = [
    { source: 'local', name: 'Завтрак домашний' },
    { source: 'local', name: 'Мой завтрак' },
  ];
  const saved = [
    { source: 'recipe', name: 'Мой завтрак' },
    { source: 'meal', name: 'Мой завтрак' },
  ];
  const merged = mergeLocalCandidates(foods, saved, 'мой завтрак');
  assert.deepEqual(merged.slice(0, 3).map((c) => c.source), ['local', 'meal', 'recipe']);
  assert.equal(merged.at(-1).name, 'Завтрак домашний');
});

test('Trace searches local Foods, Meals and Recipes before OFF/USDA', () => {
  assert.match(log, /import \{ mergeLocalCandidates, searchSavedMeals \} from '\.\/trace-local-library\.js';/);
  assert.match(log, /const savedMatches = searchLocal \? searchSavedMeals\(foodQuery, localMeals, localRecipes\) : \[\];/);
  assert.match(log, /if \(searchLocal && \(savedMatches\.length > 0 \|\| localHits\.length > 0\)\)/);
  assert.match(log, /return localLibraryResult\(localHits, savedMatches, foodQuery, searchOnly\);/);
  const localCheck = log.indexOf('const savedMatches =');
  const externalSearch = log.indexOf('if (searchOff) jobs.push(API.searchByName');
  assert.ok(localCheck > 0 && externalSearch > localCheck, 'local check runs before external search');
  assert.match(log, /searched_local: \['foods', 'meals', 'recipes'\]/);
  assert.match(log, /never pass a meal_id to log_food/);
});

test('Trace prompt and tool schemas require the local library first', () => {
  assert.match(trace, /LOCAL LIBRARY FIRST — MANDATORY SEARCH ORDER/);
  assert.match(trace, /Foods, Meals and Recipes/);
  const search = tool('search_foods');
  const logFood = tool('log_food');
  const getMeals = tool('get_meals');
  assert.match(search.description, /LOCAL-FIRST/);
  assert.match(search.description, /local_first/);
  assert.match(search.description, /meal_id/);
  assert.match(logFood.description, /LOCAL LIBRARY FIRST/);
  assert.match(logFood.description, /meal_id/);
  assert.match(getMeals.description, /LOCAL LIBRARY FIRST/);
});
