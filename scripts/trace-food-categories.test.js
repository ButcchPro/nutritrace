import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS } from '../src/lib/aiChat.js';
import { FOOD_CATEGORIES } from '../src/lib/library-categories.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const trace = read('src/components/ai/Trace.svelte');
const log = read('src/lib/trace-food-log.js');
const aiChat = read('src/lib/aiChat.js');
const categories = FOOD_CATEGORIES.map(c => c.name);

test('AI food tools expose the built-in category list', () => {
  const food = TOOLS.find(t => t.name === 'log_food');
  const proposed = TOOLS.find(t => t.name === 'propose_food');
  const replace = TOOLS.find(t => t.name === 'replace_meal_with_usda');
  assert.deepEqual(food.parameters.properties.category.enum, categories);
  assert.deepEqual(proposed.parameters.properties.category.enum, categories);
  assert.ok(proposed.parameters.required.includes('category'));
  assert.equal(food.parameters.required.includes('category'), false);
  assert.ok(replace.parameters.properties.categories);
  assert.deepEqual(replace.parameters.properties.categories.additionalProperties.enum, categories);
  for (const c of ['Фрукты и ягоды', 'Орехи и сухофрукты', 'Мясо, птица и колбасы', 'Другое']) {
    assert.ok(categories.includes(c), c);
  }
});

test('Trace validates propose_food category and saves only a built-in one', () => {
  assert.match(trace, /FOOD_CATEGORY_NAMES = FOOD_CATEGORIES\.map\(c => c\.name\)/);
  assert.match(trace, /function _cleanFoodCategory\(value\)/);
  assert.match(trace, /const category = _cleanFoodCategory\(args\?\.category\);/);
  assert.match(trace, /category is required for a new Foods library item/);
  assert.match(trace, /const payload = \{ name, brand, category, portion, unit, nutrition: clean, notes/);
  assert.match(trace, /category:\s+p\.category \|\| null/);
  const handler = trace.slice(trace.indexOf("case 'propose_food': {"), trace.indexOf('default:', trace.indexOf("case 'propose_food': {")));
  assert.match(handler, /Do not leave it blank or invent a category/);
});

test('log_food only creates a categorized library row for a new external food', () => {
  const handler = trace.slice(trace.indexOf("case 'log_food': {"), trace.indexOf("case 'search_foods': {"));
  assert.match(handler, /const category = _cleanFoodCategory\(args\?\.category\);/);
  assert.match(handler, /diaryName,\s*category,/);
  assert.match(log, /diaryName = '', category = ''/);
  assert.match(log, /category: cleanFoodCategory\(category\)/);
  assert.match(log, /Category is required when saving a new food to Foods/);
  assert.match(log, /NtApi\.createFood\(\{ \.\.\.chosen, category: ctx\.category, created_at/);
  assert.match(log, /NtApi\.createFood\(\{ \.\.\.food, category: ctx\.category, created_at/);
  assert.match(log, /keeping the same food\/source identifier, portion, meal and diary_name\. If saving to Foods, also pass category/);
});

test('the system prompt requires one exact category for every saved library food', () => {
  assert.match(trace, /FOOD LIBRARY CATEGORIES — MANDATORY ASSIGNMENT RULE/);
  assert.match(trace, /exactly ONE category from this built-in list: \$\{FOOD_CATEGORY_LIST\}/);
  assert.match(trace, /propose_food requires it; log_food requires it when save_to_catalog=true/);
  assert.match(trace, /Never invent, translate, or abbreviate category names/);
  assert.match(trace, /use "Другое"; never leave category empty/);
  assert.match(trace, /mandarin or apple → "Фрукты и ягоды"/);
  assert.match(trace, /pumpkin seeds or walnuts → "Орехи и сухофрукты"/);
  assert.match(trace, /roasted duck or chicken → "Мясо, птица и колбасы"/);
  assert.match(trace, /when saving a new OFF\/USDA food to Foods/);
  assert.match(trace, /Always pass category when calling propose_food/);
});

test('USDA meal replacement requires category mapping for newly saved foods', () => {
  assert.match(aiChat, /categories:\s*\{\s*type: 'object',\s*additionalProperties:/);
  const handler = trace.slice(trace.indexOf("case 'replace_meal_with_usda':"), trace.indexOf("case 'delete_diary_item':"));
  assert.match(handler, /const requestedCategories =/);
  assert.match(handler, /needs_categories: true/);
  assert.match(handler, /allowed_categories: FOOD_CATEGORY_NAMES/);
  assert.match(handler, /saved = await NtApi\.createFood\(\{ \.\.\.p\.match, category, created_at/);
  assert.match(trace, /If the tool returns \{needs_categories:true\}, nothing changed/);
});
