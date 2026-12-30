import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assessNutrition,
  nutritionSummary,
  presentNutrientIds,
  NUTRITION_CORE_IDS,
  NUTRITION_EXTENDED_IDS,
  NUTRITION_EXTENDED_REQUIRED,
  NUTRITION_PROFILE_SIZE,
} from '../src/lib/nutrition-coverage.js';
import { TOOLS } from '../src/lib/aiChat.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const trace = read('src/components/ai/Trace.svelte');
const log = read('src/lib/trace-food-log.js');
const aiChat = read('src/lib/aiChat.js');

const core = { calories: 200, proteins: 10, carbohydrates: 20, fat: 8 };
const extended = { fiber: 3, sugars: 2, 'saturated-fat': 1, sodium: 100 };

test('coverage requires four core values plus at least four extended nutrients', () => {
  assert.deepEqual(NUTRITION_CORE_IDS, ['calories', 'proteins', 'carbohydrates', 'fat']);
  assert.equal(NUTRITION_EXTENDED_IDS.length, 9);
  assert.equal(NUTRITION_EXTENDED_REQUIRED, 4);
  assert.equal(NUTRITION_PROFILE_SIZE, 13);

  assert.equal(assessNutrition({}).level, 'empty');
  assert.equal(assessNutrition({ calories: 100 }).level, 'sparse');
  assert.equal(assessNutrition(core).level, 'partial');
  const threeExtended = { ...core, fiber: 3, sugars: 2, 'saturated-fat': 1 };
  assert.equal(assessNutrition(threeExtended).level, 'partial');
  assert.equal(assessNutrition(core).missing_core.length, 0);
  assert.equal(assessNutrition(core).extended_present, 0);
  assert.equal(assessNutrition(threeExtended).extended_present, 3);
  const near = { calories: 200, proteins: 10, carbohydrates: 20, fiber: 3, sugars: 2, 'saturated-fat': 1, sodium: 100 };
  const missingFat = assessNutrition(near);
  assert.equal(missingFat.level, 'sparse');
  assert.deepEqual(missingFat.missing_core, ['fat']);
  const complete = assessNutrition({ ...core, ...extended });
  assert.equal(complete.level, 'complete');
  assert.equal(complete.usable, true);
  assert.equal(complete.extended_present, 4);
  assert.equal(complete.present_total, 8);
});

test('OFF presence metadata keeps zero-filled missing values out of the profile', () => {
  const zeroFilled = {
    calories: 120, proteins: 0, carbohydrates: 0, fat: 0,
    fiber: 0, sugars: 0, 'saturated-fat': 0, sodium: 0,
  };
  assert.deepEqual(presentNutrientIds(zeroFilled, { present: ['calories'] }), ['calories']);
  assert.equal(assessNutrition(zeroFilled, { present: ['calories'] }).level, 'sparse');
  assert.deepEqual(nutritionSummary(zeroFilled, { present: ['calories'] }), {
    calories: 120, proteins: null, carbohydrates: null, fat: null,
  });

  const present = ['calories', 'proteins', 'carbohydrates', 'fat', 'fiber', 'sugars', 'saturated-fat', 'sodium'];
  const zeroIsReal = assessNutrition(zeroFilled, { present });
  assert.equal(zeroIsReal.level, 'complete');
  assert.equal(nutritionSummary(zeroFilled, { present }).proteins, 0);
  assert.equal(assessNutrition(zeroFilled, { present: [] }).level, 'empty');
});

test('local rows without presence metadata treat only positive values as present', () => {
  const zeroFat = { ...core, fat: 0, ...extended };
  const local = assessNutrition(zeroFat, { requirePositive: true });
  assert.equal(local.level, 'sparse');
  assert.deepEqual(local.missing_core, ['fat']);
  assert.equal(assessNutrition(zeroFat).level, 'complete');
  assert.equal(nutritionSummary(zeroFat).fat, 0);
});

test('search candidates expose summary, coverage and USDA fallback metadata', () => {
  assert.match(log, /import \{ assessNutrition, nutritionSummary \} from '\.\/nutrition-coverage\.js';/);
  assert.match(log, /nutrition_summary: summary/);
  assert.match(log, /nutrition_coverage: coverage/);
  assert.match(log, /calories: summary\.calories/);
  assert.match(log, /const exact = findSingleExactMatch\(foodQuery, \{ local: localHits, off: offHits, usda: usdaHits \}\);/);
  assert.match(log, /const confident = .*?isConfidentNameMatch\(q, hit\.name\)/);
  assert.match(log, /USDA\.getByFdcId\(id, usdaKey\)/);
  assert.match(log, /confident\.length === 1[\s\S]*?preferred = \{ \.\.\.candidates\[0\], preferred: true \};/);
  assert.match(log, /usda_fallback: fallback\.candidates/);
  assert.match(log, /nutrition_warning: nutritionWarning\(exact\.source, match\)/);
  assert.match(log, /\(for a non-English food name, use a concise English generic name in that USDA search\)/);
});

test('incomplete logging requires explicit consent and never auto-replaces local food', () => {
  assert.match(log, /export async function logFoodTool\(\{ query, mealIdx, mealName, quantity, portionOverride, unitOverride, date, source, fdcId, foodId, barcode, searchOnly = false, saveToCatalog = null, diaryName = '', category = '', acceptIncomplete = false \}\)/);
  assert.match(log, /acceptIncomplete: acceptIncomplete === true/);
  assert.match(log, /if \(coverage\.level === 'complete' \|\| ctx\.acceptIncomplete\) return \{ coverage, blocked: null \};/);
  assert.match(log, /needs_nutrition_confirmation: true/);
  assert.match(log, /accept_incomplete: true/);
  assert.match(log, /source === 'off' && ctx\.usdaKey/);
  assert.match(log, /Local foods and recipes are not replaced automatically/);
  assert.match(log, /gate\.blocked/);
  assert.match(log, /nutrition_coverage: gate\.coverage/);
});

test('Trace prompt and tool schemas require coverage inspection and preferred fallback', () => {
  assert.match(trace, /NUTRITION COVERAGE/);
  assert.match(trace, /all four core values plus at least four of nine extended nutrients/);
  assert.match(trace, /accept_incomplete: true/);
  assert.match(trace, /needs_nutrition_confirmation/);
  assert.match(trace, /A preferred candidate is a single confident, more complete USDA match/);
  assert.match(trace, /Local foods and recipes are not auto-replaced/);
  assert.match(trace, /acceptIncomplete: args\?\.accept_incomplete === true/);

  const logTool = TOOLS.find(t => t.name === 'log_food');
  const searchTool = TOOLS.find(t => t.name === 'search_foods');
  assert.equal(logTool.parameters.properties.accept_incomplete.type, 'boolean');
  assert.match(logTool.description, /NUTRITION COVERAGE/);
  assert.match(logTool.description, /needs_nutrition_confirmation/);
  assert.match(logTool.description, /preferred candidate/);
  assert.match(logTool.description, /non-English food name/);
  assert.match(searchTool.description, /nutrition_coverage/);
  assert.match(searchTool.description, /preferred candidate/);
  assert.match(searchTool.description, /non-English food name/);
  assert.match(aiChat, /accept_incomplete: \{[\s\S]*?needs_nutrition_confirmation/);
});
