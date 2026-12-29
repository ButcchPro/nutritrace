import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const diary = readFileSync(new URL('../src/routes/Diary.svelte', import.meta.url), 'utf8');

test('getMealTotals returns rounded macro grams alongside the proportion data', () => {
  const start = diary.indexOf('function getMealTotals');
  const end = diary.indexOf('function getMealItems', start);
  const body = diary.slice(start, end);
  assert.match(body, /const proteins = Math\.round\(t\.proteins \|\| 0\);/);
  assert.match(body, /const carbohydrates = Math\.round\(t\.carbohydrates \|\| 0\);/);
  assert.match(body, /const fat = Math\.round\(t\.fat \|\| 0\);/);
  assert.match(body, /return \{ cal: Math\.round\(cal\), p, c, f, proteins, carbohydrates, fat \};/);
});

test('meal footer and bottom summary show grams, not macro percentages', () => {
  const footerStart = diary.indexOf('<span class="meal-macro-text');
  const footer = diary.slice(footerStart, diary.indexOf('</button>', footerStart));
  assert.match(footer, /\{mt\.proteins\}g/);
  assert.match(footer, /\{mt\.carbohydrates\}g/);
  assert.match(footer, /\{mt\.fat\}g/);
  assert.doesNotMatch(footer, /\{mt\.p\}%/);
  assert.doesNotMatch(footer, /\{mt\.c\}%/);
  assert.doesNotMatch(footer, /\{mt\.f\}%/);

  const summaryStart = diary.indexOf('<span class="dbb-summary-text">');
  const summary = diary.slice(summaryStart, diary.indexOf('</button>', summaryStart));
  assert.match(summary, /\{Math\.round\(totals\.proteins \|\| 0\)\}g/);
  assert.match(summary, /\{Math\.round\(totals\.carbohydrates \|\| 0\)\}g/);
  assert.match(summary, /\{Math\.round\(totals\.fat \|\| 0\)\}g/);
  assert.doesNotMatch(summary, /\{_mp\.protein\}%/);
  assert.doesNotMatch(summary, /\{_mp\.carbs\}%/);
  assert.doesNotMatch(summary, /\{_mp\.fat\}%/);
});
