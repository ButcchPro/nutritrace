import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS } from '../src/lib/aiChat.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const trace = read('src/components/ai/Trace.svelte');
const photoStart = trace.indexOf('PHOTO MEAL HANDLING');
const photoEnd = trace.indexOf('CRITICAL RULES for propose_quick_calories and propose_food', photoStart);
const photoSection = trace.slice(photoStart, photoEnd);

test('a meal photo is logged as separate foods through the food database by default', () => {
  assert.ok(photoStart > 0 && photoEnd > photoStart, 'photo meal section is present');
  assert.doesNotMatch(photoSection, /never write to the diary directly/i,
    'the old blanket photo write ban is replaced by the component-logging path');
  assert.match(photoSection, /LOG THE MEAL AS SEPARATE PRODUCTS/i);
  assert.match(photoSection, /identify each distinct food component/i);
  assert.match(photoSection, /call log_food once per component/i);
  assert.match(photoSection, /Quick Calories is NOT used for meal photos unless the user explicitly asks for it/i);
  assert.match(photoSection, /If log_food returns candidates/i);
  assert.match(photoSection, /ask which one fits/i);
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
});
