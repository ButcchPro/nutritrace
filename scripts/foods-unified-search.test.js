import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const foods = read('src/routes/Foods.svelte');
const settings = read('src/stores/settings.js');
const settingsFoods = read('src/routes/settings/Foods.svelte');
const en = JSON.parse(read('src/i18n/en.json'));
const ru = JSON.parse(read('src/i18n/ru.json'));

test('unified search is the default and an empty query stays in the library browser', () => {
  assert.match(settings, /createSettingStore\('foodsDefaultSource',\s*'all'\)/);
  assert.match(foods, /const _savedSource = foodsDefaultSource\.get\(\);/);
  assert.match(foods, /let searchSource = \(_savedSource === 'off' \|\| _savedSource === 'usda'\) \? 'all' : \(_savedSource \|\| 'all'\);/);
  assert.match(foods, /\{#if searchSource === 'all' && search\.trim\(\)\}/);
  assert.match(foods, /\{:else if searchSource === 'local' \|\| searchSource === 'shared' \|\| searchSource === 'all'/);
  assert.match(foods, /\$: _showCategoryFilters = \(searchSource === 'local' \|\| \(searchSource === 'all' && !search\.trim\(\)\)\)/);
});

test('OFF and USDA are demoted behind the advanced sources control', () => {
  assert.match(foods, /\$: _primarySourceOptions = \[/);
  const primary = foods.slice(
    foods.indexOf('$: _primarySourceOptions = ['),
    foods.indexOf('$: _advancedSourceOptions = [', foods.indexOf('$: _primarySourceOptions = [')),
  );
  assert.doesNotMatch(primary, /value: 'off'|value: 'usda'/);
  assert.match(foods, /\$: _advancedSourceOptions = \[[\s\S]*?value: 'off'[\s\S]*?value: 'usda'/);
  assert.match(foods, /_advancedSourceChips/);
  assert.match(foods, /source-chip-more/);
  assert.match(foods, /foods\.sources\.more_sources/);
  assert.doesNotMatch(settingsFoods, /<option value="off">|<option value="usda">/);
});

test('unified results prioritize complete profiles and flag incomplete ones', () => {
  assert.match(foods, /import \{ assessNutrition \} from '\.\.\/lib\/nutrition-coverage\.js';/);
  assert.match(foods, /function _allItemCoverage\(source, item\)/);
  assert.match(foods, /const _COVERAGE_LEVEL_RANK = \{ complete: 0, partial: 1, sparse: 2, empty: 3 \};/);
  assert.match(foods, /for \(const row of rows\) row\.coverage = _allItemCoverage\(row\.source, row\.item\);/);
  assert.match(foods, /rows\.sort\(\(a, b\) =>[\s\S]*?_COVERAGE_LEVEL_RANK/);
  assert.match(foods, /class="profile-warning"/);
  assert.match(foods, /ui_foods\.coverage\.incomplete/);
});

test('new source labels and coverage warning exist in both locales', () => {
  for (const [lang, dict] of [['en', en], ['ru', ru]]) {
    assert.equal(typeof dict.foods.sources.more_sources, 'string', `${lang} foods.sources.more_sources`);
    assert.equal(typeof dict.ui_foods.coverage.incomplete, 'string', `${lang} ui_foods.coverage.incomplete`);
    assert.equal(typeof dict.ui_foods.coverage.missing, 'string', `${lang} ui_foods.coverage.missing`);
  }
});
