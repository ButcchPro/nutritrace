import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS } from '../src/lib/aiChat.js';
import {
  prepareMealProposal,
  mealProposalToApi,
  MEAL_CATEGORY_NAMES,
} from '../src/lib/trace-meal-proposal.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const trace = read('src/components/ai/Trace.svelte');
const library = read('src/lib/trace-library.js');
const foods = read('src/routes/Foods.svelte');
const en = JSON.parse(read('src/i18n/en.json'));
const ru = JSON.parse(read('src/i18n/ru.json'));
const tool = (name) => TOOLS.find(t => t.name === name);

test('Trace has schemas for meal/recipe proposals and library deletion', () => {
  const meal = tool('propose_meal');
  assert.ok(meal);
  assert.deepEqual(meal.parameters.properties.kind.enum, ['meal', 'recipe']);
  assert.deepEqual(meal.parameters.required, ['kind', 'name', 'category', 'ingredients']);
  assert.deepEqual(meal.parameters.properties.category.enum, MEAL_CATEGORY_NAMES);
  assert.match(meal.description, /DOES NOT WRITE/);
  assert.match(meal.description, /recipe/i);
  assert.match(meal.parameters.properties.ingredients.items.description, /food_id/i);

  const del = tool('delete_library_item');
  assert.ok(del);
  assert.deepEqual(del.parameters.properties.item_type.enum, ['food', 'meal', 'recipe']);
  assert.deepEqual(del.parameters.required, ['item_type', 'id']);
  assert.match(del.description, /confirmation dialog/);
  assert.match(del.description, /cancelled/);
});

test('Trace wires both new tools and renders a review card for propose_meal', () => {
  assert.match(trace, /case 'propose_meal'/);
  assert.match(trace, /prepareMealProposal\(args \|\| \{\}, foods\)/);
  assert.match(trace, /_pendingMealProposal = built\.proposal/);
  assert.match(trace, /case 'delete_library_item'/);
  assert.match(trace, /deleteLibraryItemTool\(\{ item_type: args\?\.item_type, id: args\?\.id \}\)/);
  assert.match(trace, /saveMealProposal\(p\)/);
  assert.match(trace, /ui_trace\.meal_card\.save_recipe/);
  assert.match(trace, /ui_trace\.meal_card\.save_meal/);
  assert.match(trace, /async function _commitMealProposal\(logToDiary = false\)/);
  assert.match(trace, /_commitMealProposal\(true\)/);
  assert.match(trace, /ui_trace\.meal_card\.save_and_log/);
  assert.match(trace, /food_card\.log_to/);
  assert.match(trace, /<NutritionFactsBox\s+nutrition=\{_pendingMealProposal\.nutrition\}/);
  assert.match(trace, /A Meal\/Recipe review card is already awaiting the user/);
  assert.doesNotMatch(trace, /&& !\(t\.name === 'propose_meal' && _cardAwaitingUser\)/);
  assert.match(trace, /CREATING A SAVED MEAL OR RECIPE/);
  assert.match(trace, /DELETING A LIBRARY ITEM/);
});

test('library writes are confirmed and refresh an open Foods page', () => {
  assert.match(library, /confirmDialog\(_localizedDialogOptions\(/);
  assert.match(library, /if \(!ok\) return \{ cancelled: true/);
  assert.match(library, /await NtApi\.deleteFood\(numericId\)/);
  assert.match(library, /await NtApi\.deleteMeal\(numericId\)/);
  assert.match(library, /new CustomEvent\('nt:library-changed'\)/);
  assert.match(library, /new CustomEvent\('nt:library-changed'\)[\s\S]*?export async function saveMealProposal/s);
  assert.match(foods, /window\.addEventListener\('nt:library-changed', _onLibraryChanged\)/);
  assert.match(foods, /window\.removeEventListener\('nt:library-changed', _onLibraryChanged\)/);
});

test('recipe proposal divides ingredients and weight by servings', () => {
  const args = {
    kind: 'recipe',
    name: 'Рыбный пирог',
    category: 'Выпечка',
    servings: 8,
    ingredients: [
      { name: 'Форель', portion: 400, unit: 'g', nutrition: { calories: 600, proteins: 80, fat: 24, carbohydrates: 0, 'saturated-fat': 10, sodium: 200, cholesterol: 100, calcium: 50, 'vitamin-d': 10 } },
      { name: 'Фило', portion: 200, unit: 'g', nutrition: { calories: 700, proteins: 20, fat: 20, carbohydrates: 120, fiber: 5, sugars: 2, sodium: 400, iron: 3 } },
    ],
  };
  const { proposal } = prepareMealProposal(args, []);
  assert.equal(proposal.kind, 'recipe');
  assert.equal(proposal.servings, 8);
  assert.equal(proposal.totals.calories, 1300);
  assert.equal(proposal.nutrition.calories, 162.5);
  assert.equal(proposal.nutrition.carbohydrates, 15);
  assert.equal(proposal.portion, 75);
  assert.equal(proposal.total_weight_g, 600);
  const api = mealProposalToApi(proposal);
  assert.equal(api.is_recipe, true);
  assert.equal(api.servings, 8);
  assert.equal(api.nutrition.calories, 162.5);
  assert.equal(api.items[0].name, 'Форель');
  assert.equal('totals' in api, false);
});

test('local-food ingredients are scaled with units and piece weights', () => {
  const foods = [
    { id: 1, name: 'Курица', portion: 100, unit: 'g', nutrition: { calories: 180, proteins: 24, fat: 9, carbohydrates: 1, fiber: 0.5, sugars: 0.5, 'saturated-fat': 2, sodium: 150, cholesterol: 80 } },
    { id: 8, name: 'Яйцо', portion: 1, unit: 'piece', alt_units: [{ abbr: 'piece', grams: 46 }], nutrition: { calories: 90.16, proteins: 6.2606, fat: 6.8264, carbohydrates: 0.5, fiber: 0.2, sugars: 0.3, 'saturated-fat': 1.98, sodium: 95, cholesterol: 180 } },
  ];
  const chicken = prepareMealProposal({
    kind: 'meal', name: 'Обед', category: 'Основные блюда',
    ingredients: [{ food_id: 1, portion: 150, unit: 'g' }],
  }, foods).proposal;
  assert.equal(chicken.kind, 'meal');
  assert.equal(chicken.items[0].name, 'Курица');
  assert.equal(chicken.items[0].nutrition.calories, 270);
  assert.equal(chicken.nutrition.calories, 270);
  assert.equal(chicken.portion, 100);

  const eggs = prepareMealProposal({
    kind: 'recipe', name: 'Яичница', category: 'Завтраки', servings: 2,
    ingredients: [{ food_id: 8, portion: 1, unit: 'piece', quantity: 2 }],
  }, foods).proposal;
  assert.equal(eggs.total_weight_g, 92);
  assert.equal(eggs.portion, 46);
  assert.equal(eggs.totals.calories, 180.32);
  assert.equal(eggs.nutrition.calories, 90.16);
  assert.equal(eggs.items[0].quantity, 2);
});

test('invalid meal/recipe proposals are rejected instead of written', () => {
  const base = {
    kind: 'recipe', name: 'Тест', category: 'Другое', servings: 2,
    ingredients: [{ name: 'X', portion: 100, unit: 'g', nutrition: { calories: 100 } }],
  };
  assert.match(prepareMealProposal({ ...base, category: 'Выдуманная' }, []).error, /category must be/);
  assert.match(prepareMealProposal({ ...base, servings: undefined }, []).error, /servings must be/);
  assert.match(prepareMealProposal({ ...base, ingredients: [] }, []).error, /ingredients must contain/);
  assert.match(prepareMealProposal({ ...base, ingredients: [{ food_id: 999, portion: 100 }] }, []).error, /not in the current Foods library/);
  assert.match(prepareMealProposal({ ...base, ingredients: [{ name: 'X', portion: 100, unit: 'g' }] }, []).error, /nutrition\.calories/);
  assert.match(prepareMealProposal(base, []).error, /nutrition profile is incomplete/);
});

test('new Trace library i18n keys exist in both locales', () => {
  for (const [lang, dict] of [['en', en], ['ru', ru]]) {
    for (const key of ['recipe', 'meal', 'servings', 'one_serving', 'one_meal', 'save_recipe', 'save_meal', 'save_and_log', 'saved', 'saved_and_logged']) {
      assert.equal(typeof dict.ui_trace.meal_card[key], 'string', `${lang} ui_trace.meal_card.${key}`);
    }
    for (const key of ['id_required', 'invalid_type', 'not_found', 'wrong_type', 'type_food', 'type_meal', 'type_recipe', 'delete_title', 'delete_message', 'delete_failed']) {
      assert.equal(typeof dict.ui_js.trace_library[key], 'string', `${lang} ui_js.trace_library.${key}`);
    }
  }
});
