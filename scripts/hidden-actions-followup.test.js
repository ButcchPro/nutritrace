import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const foodEditor = read('src/routes/FoodEditor.svelte');
const mealEditor = read('src/routes/MealEditor.svelte');
const foods = read('src/routes/Foods.svelte');
const goals = read('src/routes/Goals.svelte');
const statistics = read('src/routes/Statistics.svelte');
const trace = read('src/components/ai/Trace.svelte');
const attach = read('src/components/ai/AttachImageButton.svelte');
const notifications = read('src/components/settings/SettingsNotifications.svelte');
const backup = read('src/components/settings/SettingsBackup.svelte');
const unitPicker = read('src/components/ui/UnitPicker.svelte');
const wellness = read('src/routes/Wellness.svelte');
const profile = read('src/routes/Profile.svelte');
const scanner = read('src/components/foods/BarcodeScanner.svelte');
const nutritionFacts = read('src/components/ui/NutritionFactsBox.svelte');
const diary = read('src/routes/Diary.svelte');
const en = JSON.parse(read('src/i18n/en.json'));
const ru = JSON.parse(read('src/i18n/ru.json'));

test('notes setting controls quick-add notes, while editors keep notes editable', () => {
  assert.doesNotMatch(foodEditor, /\{#if \$foodsShowNotes\}\s*<div class="card editor-card">/);
  assert.doesNotMatch(mealEditor, /\{#if \$foodsShowNotes\}\s*<div class="card editor-card">/);
  assert.match(foods, /\{#if \$foodsShowNotes && promptFood && \(promptFood\.notes \|\| ''\)\.trim\(\)\}/);
});

test('extra units and custom nutrient management are reachable from the editor', () => {
  assert.match(foodEditor, /_showUnitMetadataExpanded/);
  assert.match(foodEditor, /ui_food_editor\.extra_units\.show/);
  assert.match(foodEditor, /push\('\/settings\/nutrients'\)/);
  assert.match(unitPicker, /ui_misc\.unit_picker\.manage/);
  assert.match(unitPicker, /settings\/customUnits/);
});

test('MealEditor scanner includes USDA, and goals/statistics expose mobile controls', () => {
  assert.match(mealEditor, /\$offEnabled \|\| \(\$usdaEnabled && \$usdaApiKey\) \|\| pickerFoods\.some/);
  assert.match(goals, /\.goals-all-filter \{[\s\S]{0,80}display: flex;/);
  assert.match(goals, /class="btn-icon goals-mobile-reset"/);
  assert.match(statistics, /class="summary-insights"/);
});

test('Trace exposes quick actions and settings expose warnings/links', () => {
  assert.match(trace, /function prefillQuick\(prefix\)/);
  assert.match(trace, /ui_trace\.quick\.photo/);
  assert.match(trace, /ui_trace\.quick\.prefill_log_food/);
  assert.match(trace, /attachImageButton\?\.openPicker\(\)/);
  assert.match(trace, /ui_trace\.chat\.send/);
  assert.match(trace, /ui_trace\.chat\.remove_image/);
  assert.match(attach, /export function openPicker\(\)/);
  assert.match(notifications, /requires_push/);
  assert.match(backup, /portable_heading/);
  assert.match(wellness, /async function syncAllProviders\(\)/);
  assert.match(wellness, /wl-sync-all-icon-btn/);
  assert.match(profile, /@media \(hover: none\)/);
  assert.match(scanner, /overflow-y: auto/);
  assert.equal(typeof en.ui_trace.quick.log_food, 'string');
  assert.equal(typeof ru.ui_trace.quick.log_food, 'string');
  assert.equal(typeof ru.settings_notifications.reminders.requires_push, 'string');
});

test('custom nutrients are included in read-only nutrition, goals and diary totals', () => {
  assert.match(nutritionFacts, /customNutriments/);
  assert.match(nutritionFacts, /\$: allNutriments = \[\.\.\.NUTRIMENTS/);
  assert.match(nutritionFacts, /function _nutrientLabel\(n\)/);
  assert.match(goals, /\.\.\.NUTRIMENTS, \.\.\.\(Array\.isArray\(\$customNutriments\)/);
  assert.match(diary, /\$: _allNutriments = \[\.\.\.NUTRIMENTS/);
  assert.match(diary, /_allNutriments\.filter\(/);
});
