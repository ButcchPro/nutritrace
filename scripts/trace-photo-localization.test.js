import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS } from '../src/lib/aiChat.js';
import { normalizeUiLocale, uiLocaleInfo } from '../src/lib/ai-localization.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const trace = read('src/components/ai/Trace.svelte');
const log = read('src/lib/trace-food-log.js');
const helpers = read('server/lib/diary-helpers.js');
const photoStart = trace.indexOf('PHOTO MEAL HANDLING');
const photoEnd = trace.indexOf('CRITICAL RULES for propose_quick_calories and propose_food', photoStart);
const photoSection = trace.slice(photoStart, photoEnd);
const ruleStart = trace.indexOf('PHOTO DIARY NAMES — MANDATORY LOCALIZATION RULE');
const ruleEnd = trace.indexOf('You have FULL ACCESS', ruleStart);
const ruleSection = trace.slice(ruleStart, ruleEnd);

test('UI locale names normalize region variants and fall back to the code', () => {
  assert.deepEqual(uiLocaleInfo('ru-RU'), { code: 'ru', name: 'Russian' });
  assert.deepEqual(uiLocaleInfo('EN_us'), { code: 'en', name: 'English' });
  assert.equal(normalizeUiLocale(''), 'en');
  assert.deepEqual(uiLocaleInfo('xx-YY'), { code: 'xx', name: 'xx' });
});

test('Trace sends the current interface locale to the AI system prompt', () => {
  assert.match(trace, /import \{ get \} from 'svelte\/store';/);
  assert.match(trace, /import \{ _, locale \} from 'svelte-i18n';/);
  assert.match(trace, /const uiLanguage = uiLocaleInfo\(get\(locale\) \|\| DB\.getSetting\('language', 'en'\)\);/);
  assert.match(trace, /uiLocale: uiLanguage\.code, uiLanguageName: uiLanguage\.name/);
  assert.ok(ruleStart > 0 && ruleEnd > ruleStart, 'localization rule is in the system prompt');
  assert.match(ruleSection, /Every diary entry created from a meal-photo analysis MUST be written in the current interface language/);
  assert.match(ruleSection, /\$\{ctx\.uiLanguageName\}, \$\{ctx\.uiLocale\}/);
  assert.match(ruleSection, /pass a natural localized display name in diary_name/);
  assert.match(ruleSection, /never renames the shared Foods library row/);
  assert.match(ruleSection, /propose_food and propose_quick_calories/);
});

test('the photo workflow requires localized names in plans and confirmed logs', () => {
  assert.match(photoSection, /localized name in the current interface language/);
  assert.match(photoSection, /For every confirmed log_food or log_meal from this photo, pass diary_name/);
  assert.match(photoSection, /keep the same diary_name when retrying after needs_catalog_choice/);
  assert.match(trace, /For a meal photo, put the localized name in the current interface language/);
});

test('log_food and log_meal expose diary_name for photo-analysis snapshots', () => {
  const food = TOOLS.find(t => t.name === 'log_food');
  const meal = TOOLS.find(t => t.name === 'log_meal');
  assert.ok(food.parameters.properties.diary_name, 'log_food accepts diary_name');
  assert.ok(meal.parameters.properties.diary_name, 'log_meal accepts diary_name');
  assert.match(food.parameters.properties.diary_name.description, /current interface language/);
  assert.match(food.parameters.properties.diary_name.description, /never the Foods library row/);
  assert.match(meal.description, /current interface language/);
  assert.match(meal.description, /never renames the saved Meal\/Recipe/);
  const quick = TOOLS.find(t => t.name === 'propose_quick_calories');
  const proposedFood = TOOLS.find(t => t.name === 'propose_food');
  assert.match(quick.parameters.properties.name.description, /current interface language/);
  assert.match(proposedFood.parameters.properties.name.description, /current interface language/);
});

test('Trace passes diary_name through both logging handlers', () => {
  assert.match(trace, /function _cleanDiaryName\(value\)/);
  assert.match(trace, /const diaryName = _cleanDiaryName\(args\?\.diary_name\);/);
  assert.match(trace, /saveToCatalog: typeof args\?\.save_to_catalog === 'boolean' \? args\.save_to_catalog : null,\s*diaryName,/);
  assert.match(trace, /const loggedName = diaryName \|\| saved\.name;/);
  assert.match(trace, /source_name: saved\.name/);
  assert.match(trace, /name: loggedName,/);
  assert.match(trace, /food_name: loggedName,/);
});

test('logFoodTool localizes only the diary snapshot, not the library source', () => {
  assert.match(log, /foodId, barcode, searchOnly = false, saveToCatalog = null, diaryName = ''/);
  assert.match(log, /name: ctx\.diaryName \|\| food\.name,/);
  assert.match(log, /if \(ctx\.diaryName && food\.name && ctx\.diaryName !== food\.name\) item\.source_name = food\.name;/);
  assert.match(log, /food_name: item\.name \|\| food\.name/);
  assert.match(log, /food_name: item\.name \|\| saved\.name/);
  assert.match(log, /keeping the same food\/source identifier, portion, meal and diary_name/);
  assert.match(log, /NtApi\.createFood\(\{ \.\.\.chosen, category: ctx\.category, created_at/);
  assert.match(log, /NtApi\.createFood\(\{ \.\.\.food, category: ctx\.category, created_at/);
  assert.match(log, /const item = scaledItem\(saved, ctx\);/);
});

test('localized diary names keep resolving the source food/recipe image', () => {
  assert.match(helpers, /const sourceName = _norm\(it\.source_name\);/);
  assert.match(helpers, /const live = lookup\(name\) \|\| \(sourceName && sourceName !== name \? lookup\(sourceName\) : ''\);/);
});
