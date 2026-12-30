import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS } from '../src/lib/aiChat.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const trace = read('src/components/ai/Trace.svelte');
const log = read('src/lib/trace-food-log.js');
const aiChat = read('src/lib/aiChat.js');
const tool = name => TOOLS.find(t => t.name === name);

test('log_food has an explicit save_to_catalog choice and guards new external foods', () => {
  const t = tool('log_food');
  assert.equal(t.parameters.properties.save_to_catalog.type, 'boolean');
  assert.match(t.description, /needs_catalog_choice/);
  assert.match(t.description, /diary only/);
  assert.match(log, /function catalogChoice\(food, source, ctx\)/);
  assert.match(log, /if \(typeof ctx\.saveToCatalog === 'boolean'\) return null;/);
  assert.match(log, /const choice = catalogChoice\(chosen, 'off', ctx\);\s*if \(choice\) return choice;/);
  assert.match(log, /const choice = catalogChoice\(food, 'usda', ctx\);\s*if \(choice\) return choice;/);
  assert.match(log, /if \(ctx\.saveToCatalog\) \{[\s\S]*?await NtApi\.createFood/);
  assert.match(log, /oneOffFood\(chosen\)/);
  assert.match(log, /oneOffFood\(food\)/);
  assert.doesNotMatch(log, /const saved = existing \|\| await NtApi\.createFood/);
  assert.doesNotMatch(log, /saved = existing \|\| await NtApi\.createFood/);
});

test('a diary-only snapshot gets no catalog id and logs nothing when the choice is unknown', () => {
  assert.match(log, /function oneOffFood\(food\) \{[\s\S]*?const \{ id, server_id, \.\.\.rest \} = food \|\| \{\};[\s\S]*?return rest;/);
  assert.match(log, /needs_catalog_choice: true/);
  assert.match(log, /Nothing has been logged/);
  assert.match(log, /in_foods_library: !!existing \|\| ctx\.saveToCatalog === true/);
  assert.match(log, /in_foods_library: true/);
});

test('Trace passes the boolean through to log_food', () => {
  assert.match(trace, /saveToCatalog: typeof args\?\.save_to_catalog === 'boolean' \? args\.save_to_catalog : null/);
});

test('the system prompt asks the catalog question before saving a new food', () => {
  assert.match(trace, /CATALOG CHOICE: local foods/);
  assert.match(trace, /save it to Foods or add it to the diary only/);
  assert.match(trace, /If log_food returns needs_catalog_choice/);
  assert.match(trace, /Never choose for the user/);
  assert.match(trace, /use the same save_to_catalog value for each log_food call/);
});

test('the propose_food card offers Diary Only and no longer forces a Foods row', () => {
  const fn = trace.slice(trace.indexOf('async function _commitFoodDiaryOnly'));
  const body = fn.slice(0, fn.indexOf('\n  }\n'));
  assert.match(body, /addDiaryItem\(/);
  assert.doesNotMatch(body, /createFood|_saveProposedFood/);
  assert.match(trace, /on:click=\{_commitFoodDiaryOnly\}/);
  assert.match(trace, /ui_trace\.food_card\.add_diary_only/);
  assert.match(trace, /ui_trace\.food_card\.logged_diary_only/);
  assert.match(tool('propose_food').description, /Diary Only/);
  assert.match(tool('propose_food').description, /Save to Foods & Diary/);
});

test('replace_meal_with_usda asks for a catalog choice before creating new USDA foods', () => {
  const t = tool('replace_meal_with_usda');
  assert.equal(t.parameters.properties.save_to_catalog.type, 'boolean');
  assert.match(t.description, /needs_catalog_choice/);
  const start = trace.indexOf("case 'replace_meal_with_usda'");
  const body = trace.slice(start, trace.indexOf("case 'delete_diary_item'", start));
  assert.match(body, /const newFoods = planned\.filter/);
  assert.match(body, /if \(newFoods\.length && saveToCatalog === null\)/);
  assert.match(body, /needs_catalog_choice: true/);
  assert.match(body, /if \(!saved && saveToCatalog\)/);
  assert.match(body, /catalog_note_save/);
  assert.match(body, /const \{ id: _id, server_id: _server_id, \.\.\.oneOff \} = p\.match/);
});

test('the quick-calories description no longer claims log_food always creates a food row', () => {
  assert.match(tool('log_quick_calories').description, /lets the user choose whether to save it to Foods or keep it diary-only/);
  assert.doesNotMatch(tool('log_quick_calories').description, /creates a reusable food row/);
});

test('new i18n keys exist for both card labels and USDA confirmation notes', () => {
  for (const file of ['src/i18n/en.json', 'src/i18n/ru.json']) {
    const dict = JSON.parse(read(file));
    assert.ok(dict.ui_trace.food_card.add_diary_only);
    assert.ok(dict.ui_trace.food_card.logged_diary_only);
    assert.ok(dict.ui_trace.usda_confirm.catalog_note_save);
    assert.ok(dict.ui_trace.usda_confirm.catalog_note_diary);
  }
});
