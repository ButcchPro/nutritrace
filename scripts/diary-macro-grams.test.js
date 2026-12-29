import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Nutrition } from '../src/lib/nutrition.js';

const diary = readFileSync(new URL('../src/routes/Diary.svelte', import.meta.url), 'utf8');
const macroRing = readFileSync(new URL('../src/components/diary/MacroRing.svelte', import.meta.url), 'utf8');

test('getMealTotals returns rounded macro grams alongside the proportion data', () => {
  const start = diary.indexOf('function getMealTotals');
  const end = diary.indexOf('function getMealItems', start);
  const body = diary.slice(start, end);
  assert.match(body, /const proteins = Math\.round\(t\.proteins \|\| 0\);/);
  assert.match(body, /const carbohydrates = Math\.round\(t\.carbohydrates \|\| 0\);/);
  assert.match(body, /const fat = Math\.round\(t\.fat \|\| 0\);/);
  assert.match(body, /const macroPcts = Nutrition\.macroPercents\(t\);/);
  assert.match(body, /p: macroPcts\.protein/);
  assert.match(body, /c: macroPcts\.carbs/);
  assert.match(body, /f: macroPcts\.fat/);
  assert.match(body, /proteins, carbohydrates, fat/);
});

test('meal footer and bottom summary show labeled macro grams, not percentages', () => {
  const footerStart = diary.indexOf('<span class="meal-macro-text');
  const footer = diary.slice(footerStart, diary.indexOf('</button>', footerStart));
  assert.match(footer, /abbr_protein'\)\}: \{mt\.proteins\} \{_gramUnit\}/);
  assert.match(footer, /abbr_carbs'\)\}: \{mt\.carbohydrates\} \{_gramUnit\}/);
  assert.match(footer, /abbr_fat'\)\}: \{mt\.fat\} \{_gramUnit\}/);
  assert.doesNotMatch(footer, /\{mt\.proteins\} \{_gramUnit\} \{\$_/);
  assert.doesNotMatch(footer, /\{mt\.carbohydrates\} \{_gramUnit\} \{\$_/);
  assert.doesNotMatch(footer, /\{mt\.fat\} \{_gramUnit\} \{\$_/);
  assert.doesNotMatch(footer, /\{mt\.p\}%/);
  assert.doesNotMatch(footer, /\{mt\.c\}%/);
  assert.doesNotMatch(footer, /\{mt\.f\}%/);

  const summaryStart = diary.indexOf('<span class="dbb-summary-text">');
  const summary = diary.slice(summaryStart, diary.indexOf('</button>', summaryStart));
  assert.match(summary, /abbr_protein'\)\}: \{Math\.round\(totals\.proteins \|\| 0\)\} \{_gramUnit\}/);
  assert.match(summary, /abbr_carbs'\)\}: \{Math\.round\(totals\.carbohydrates \|\| 0\)\} \{_gramUnit\}/);
  assert.match(summary, /abbr_fat'\)\}: \{Math\.round\(totals\.fat \|\| 0\)\} \{_gramUnit\}/);
  assert.doesNotMatch(summary, /\{Math\.round\(totals\.proteins \|\| 0\)\} \{_gramUnit\} \{\$_/);
  assert.doesNotMatch(summary, /\{Math\.round\(totals\.carbohydrates \|\| 0\)\} \{_gramUnit\} \{\$_/);
  assert.doesNotMatch(summary, /\{Math\.round\(totals\.fat \|\| 0\)\} \{_gramUnit\} \{\$_/);
  assert.doesNotMatch(summary, /\{_mp\.protein\}%/);
  assert.doesNotMatch(summary, /\{_mp\.carbs\}%/);
  assert.doesNotMatch(summary, /\{_mp\.fat\}%/);
});

test('macro percentage rounding is shared and always adds up to 100', () => {
  assert.deepEqual(
    Nutrition.macroPercents({ fat: 10, carbohydrates: 20, proteins: 30 }),
    { fat: 31, carbs: 28, protein: 41 }
  );
  for (const [fat, carbohydrates, proteins] of [
    [1, 1, 1], [10, 20, 30], [3.3, 17.7, 42.1], [77, 0, 1]
  ]) {
    const pct = Nutrition.macroPercents({ fat, carbohydrates, proteins });
    assert.equal(pct.fat + pct.carbs + pct.protein, 100);
  }
  assert.match(macroRing, /\$: macroPcts = Nutrition\.macroPercents\(/);
});

test('the collapsed bottom bar has no macro or calorie strip', () => {
  assert.doesNotMatch(diary, /class="dbb-macro-bar"/);
  assert.doesNotMatch(diary, /class="dbb-mb-/);
  assert.doesNotMatch(diary, /class="dbb-progress"/);
  assert.doesNotMatch(diary, /dbb-progress-fill/);
  assert.match(diary, /class="dbb-water-strip"/);
});
