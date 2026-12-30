import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const diary = read('../src/routes/Diary.svelte');
const fasting = read('../src/components/diary/FastingWidget.svelte');
const insights = read('../src/components/diary/FastingInsights.svelte');
const en = JSON.parse(read('../src/i18n/en.json'));
const ru = JSON.parse(read('../src/i18n/ru.json'));

test('diary header keeps water progress and no summary shortcut', () => {
  assert.doesNotMatch(diary, /<span class="material-symbols-rounded">summarize<\/span>/);
  assert.doesNotMatch(diary, /diaryShowNutritionSummary/);
  assert.doesNotMatch(diary, /diary\.actions\.nutrition_summary/);
  assert.match(diary, /water-topbar-badge/);
  assert.match(diary, /_waterBadgeText/);
  assert.match(diary, /_energyUnitLabel = \$energyUnit === 'kJ'/);
});

test('the diary owns the ring and gram-only macro cards; the old summary sheet is gone', () => {
  assert.doesNotMatch(diary, /Nutrition Summary Modal/);
  assert.doesNotMatch(diary, /ns-sheet/);
  assert.doesNotMatch(diary, /open_full_summary/);
  assert.match(diary, /class="diary-main-summary"/);
  const daySummary = read('../src/components/diary/DaySummaryWidget.svelte');
  assert.match(daySummary, /hideLegend=\{true\}/);
  assert.doesNotMatch(daySummary, /macroLegendMode/);
  assert.doesNotMatch(daySummary, /open_in_full/);
  assert.match(daySummary, /dsw-macro-pill/);
  assert.match(daySummary, /unit_symbols\.g/);
});

test('the diary bottom bar has no orange calorie progress strip', () => {
  assert.doesNotMatch(diary, /class="dbb-progress"/);
  assert.doesNotMatch(diary, /dbb-progress-fill/);
  assert.match(diary, /class="dbb-water-strip"/);
});

test('meal cards keep one add-food affordance and label the quick-calorie action', () => {
  const start = diary.indexOf('<div class="meal-header"');
  const header = diary.slice(start, diary.indexOf('</div>', start));
  assert.doesNotMatch(header, /ui_diary\.meal\.add_food_to/);
  assert.match(header, /ui_diary\.meal\.quick_calories_for/);
  assert.match(header, /meal-quick-label/);
  assert.match(diary, /<button class="meal-add-row"/);
  assert.match(diary, /<button type="button" class="meal-empty"/);
  assert.match(diary, /_mealEnergy\.value\.toLocaleString\(\$locale \|\| undefined\)\} \{_energyUnitLabel\}/);
});

test('fasting idle card uses centered wrapping chips, a half-size start button and sage/amber accents', () => {
  const cardCss = fasting.slice(fasting.indexOf('.fasting-card {'), fasting.indexOf('.fasting-card.active'));
  assert.match(cardCss, /margin: 0;/);
  assert.doesNotMatch(cardCss, /var\(--page-px\)/);
  assert.match(fasting, /class="fast-idle-head"/);
  const presetsCss = fasting.slice(fasting.indexOf('.fast-idle-presets {'), fasting.indexOf('.fast-preset {'));
  assert.match(presetsCss, /flex-wrap: wrap;/);
  assert.match(presetsCss, /justify-content: center;/);
  assert.doesNotMatch(presetsCss, /overflow-x: auto/);
  assert.match(fasting, /\.fast-preset \{[\s\S]*?align-items: center;[\s\S]*?justify-content: center;/);
  assert.match(fasting, /\.fast-start-btn \{\s*width: 50%; height: 28px;/);
  assert.doesNotMatch(fasting, /border-left:\s*3px/);
  assert.match(fasting, /\.fast-preset\.active \{[\s\S]*?var\(--macro-fat\)/);
  assert.match(fasting, /\.fast-end-btn \{[\s\S]*?background: #1F2937;[\s\S]*?color: #FFFFFF;/);
  assert.doesNotMatch(fasting, /linear-gradient/);
  assert.match(fasting, /_lastFastDurationLabel/);
  assert.match(fasting, /unit_symbols\.h/);
  assert.doesNotMatch(fasting, /#8b5cf6/i);
  assert.doesNotMatch(insights, /#8b5cf6/i);
});

test('fasting widgets use a stopwatch icon instead of a restaurant icon', () => {
  assert.match(fasting, /class="material-symbols-rounded fast-icon">timer<\/span>/);
  assert.match(insights, /class="material-symbols-rounded fi-icon">timer<\/span>/);
  assert.doesNotMatch(fasting, />restaurant<\/span>/);
  assert.doesNotMatch(insights, />restaurant<\/span>/);
});

test('fasting built-in presets no longer offer 20:4', () => {
  assert.doesNotMatch(fasting, /label:\s*'20:4'/);
  for (const label of ['14:10', '16:8', '18:6', 'OMAD']) {
    assert.match(fasting, new RegExp(`label:\\s*'${label}'`));
  }
});

test('short unit symbols exist in both source locales', () => {
  for (const key of ['g', 'kg', 'ml', 'l', 'fl_oz', 'gal', 'kcal', 'kj', 'h', 'min', 'd']) {
    assert.equal(typeof en.unit_symbols[key], 'string', `en.unit_symbols.${key}`);
    assert.equal(typeof ru.unit_symbols[key], 'string', `ru.unit_symbols.${key}`);
  }
  assert.equal(ru.unit_symbols.g, 'г');
  assert.equal(ru.unit_symbols.ml, 'мл');
  assert.equal(ru.unit_symbols.kcal, 'ккал');
  assert.equal(ru.unit_symbols.h, 'ч');
});
