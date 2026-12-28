import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const aiChat = read('src/lib/aiChat.js');
const trace = read('src/components/ai/Trace.svelte');
const api = read('src/lib/api.js');
const logModule = read('src/lib/trace-food-log.js');

test('log_food schema pins source and USDA fdc_id and mentions USDA search', () => {
  assert.match(aiChat, /name: 'log_food'[\s\S]*?source:\s*\{\s*type: 'string',\s*enum: \['local', 'off', 'usda'\]/);
  assert.match(aiChat, /name: 'log_food'[\s\S]*?fdc_id:\s*\{/);
  assert.match(aiChat, /USDA FoodData Central/);
  assert.doesNotMatch(aiChat, /USDA is NOT searched here/);
});

test('replace_meal_with_usda is a schema tool requiring meal', () => {
  assert.match(aiChat, /name:\s*'replace_meal_with_usda',[\s\S]*?required:\s*\['meal'\]/);
});

test('Trace delegates log_food and confirms USDA meal replacement', () => {
  assert.match(trace, /case 'log_food'[\s\S]*?logFoodTool\(/);
  assert.match(trace, /case 'replace_meal_with_usda'[\s\S]*?confirmDialog\(\{[\s\S]*?confirmText: \$_\(['"]ui_trace\.usda_confirm\.replace['"]\)/);
});

test('Trace prompt documents USDA replacement', () => {
  assert.match(trace, /REPLACING A MEAL WITH USDA/);
  assert.match(trace, /replace_meal_with_usda/);
});

test('USDA detail lookup exists', () => {
  assert.match(api, /async getByFdcId\(/);
  assert.match(api, /\/food\/'\s*\+\s*encodeURIComponent/);
});

test('the logging module queries all sources and pins USDA by id', () => {
  assert.match(logModule, /API\.searchByName/);
  assert.match(logModule, /USDA\.searchByName/);
  assert.match(logModule, /USDA\.getByFdcId/);
  assert.match(logModule, /NtApi\.getFoods/);
  assert.match(logModule, /findSingleExactMatch/);
  assert.match(logModule, /mergeCandidates/);
});
