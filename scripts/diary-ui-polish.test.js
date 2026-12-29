import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const diary = read('../src/routes/Diary.svelte');
const fasting = read('../src/components/diary/FastingWidget.svelte');
const insights = read('../src/components/diary/FastingInsights.svelte');
const en = JSON.parse(read('../src/i18n/en.json'));
const ru = JSON.parse(read('../src/i18n/ru.json'));

test('diary header actions are distinct and the water button carries progress', () => {
  assert.match(diary, /<span class="material-symbols-rounded">summarize<\/span>/);
  assert.doesNotMatch(diary, /<span class="material-symbols-rounded">monitoring<\/span>/);
  assert.match(diary, /water-topbar-badge/);
  assert.match(diary, /_waterBadgeText/);
  assert.match(diary, /_energyUnitLabel = \$energyUnit === 'kJ'/);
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

test('fasting idle card uses one scrollable chip row, a full-width start button and the blue accent', () => {
  const cardCss = fasting.slice(fasting.indexOf('.fasting-card {'), fasting.indexOf('.fasting-card.active'));
  assert.match(cardCss, /margin: 0;/);
  assert.doesNotMatch(cardCss, /var\(--page-px\)/);
  assert.match(fasting, /class="fast-idle-head"/);
  assert.match(fasting, /\.fast-idle-presets \{[\s\S]*?flex-wrap: nowrap;[\s\S]*?overflow-x: auto;/);
  assert.match(fasting, /\.fast-start-btn \{ width: 100%;/);
  assert.match(fasting, /border-left: 3px solid var\(--info\);/);
  assert.match(fasting, /\.fast-preset\.active \{[\s\S]*?var\(--info\)/);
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
