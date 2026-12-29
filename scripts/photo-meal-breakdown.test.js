import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS } from '../src/lib/aiChat.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const trace = read('src/components/ai/Trace.svelte');
const photoStart = trace.indexOf('PHOTO MEAL HANDLING');
const photoEnd = trace.indexOf('CRITICAL RULES for propose_quick_calories and propose_food', photoStart);
const photoSection = trace.slice(photoStart, photoEnd);

test('a meal photo is planned first and written only after confirmation', () => {
  assert.ok(photoStart > 0 && photoEnd > photoStart, 'photo meal section is present');
  assert.doesNotMatch(photoSection, /never write to the diary directly/i,
    'the old blanket photo write ban is replaced by the component-logging path');
  assert.match(photoSection, /LOGGING A PHOTO — BUILD A PLAN AND ASK FIRST/i);
  assert.match(photoSection, /ONE WHOLE DISH/);
  assert.match(photoSection, /SEPARATE COMPONENTS/);
  assert.match(photoSection, /UNCERTAIN whether to split/);
  assert.match(photoSection, /search_foods/);
  assert.match(photoSection, /get_meals/);
  assert.match(photoSection, /call log_food once per component/i);
  assert.match(photoSection, /Only after the user confirms/);
  assert.match(photoSection, /do not invent an estimate/);
  assert.match(photoSection, /Quick Calories is NOT used for meal photos unless the user explicitly asks for it/i);
  assert.match(photoSection, /show those and ask/i);
});

test('the follow-up option stays intact: candidates need a user choice, not an auto-pick', () => {
  assert.match(photoSection, /never pick one yourself/i);
  assert.match(photoSection, /do not silently collapse the meal into a quick-calorie entry/i);
});

test('log_food explains the photo-meal component path', () => {
  const d = TOOLS.find(t => t.name === 'log_food').description;
  assert.match(d, /MEAL PHOTO/i);
  assert.match(d, /once per component/i);
  assert.match(d, /separate diary entry/i);
  assert.match(d, /never use log_food as a search step/i);
});

test('photo search and recipe logging are read-only until confirmation', () => {
  const search = TOOLS.find(t => t.name === 'search_foods');
  const meal = TOOLS.find(t => t.name === 'log_meal');
  assert.ok(search, 'search_foods tool exists');
  assert.ok(meal, 'log_meal tool exists');
  assert.match(search.description, /Read-only search/);
  assert.match(search.description, /ask for confirmation/);
  assert.match(meal.description, /ask for confirmation/);
  assert.match(trace, /case 'search_foods'/);
  assert.match(trace, /case 'log_meal'/);
  assert.match(trace, /searchOnly: true/);
  assert.match(trace, /const saved = await NtApi\.getMeal\(mealId\);/);
  assert.match(trace, /await addDiaryItem\(\{/);
  const log = read('src/lib/trace-food-log.js');
  assert.match(log, /searchOnly = false/);
  assert.match(log, /if \(searchOnly\) return \{ match: candidateOf\('local', hit\) \};/);
  assert.match(log, /if \(searchOnly\) return \{ match: candidateOf\('off', food\) \};/);
  assert.match(log, /if \(searchOnly\) return \{ match: candidateOf\('usda', food\) \};/);
});
