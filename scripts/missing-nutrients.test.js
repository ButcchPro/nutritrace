import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NUTRIMENTS, Nutrition } from '../src/lib/nutrition.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const api = read('src/lib/api.js');

function usdaMapper() {
  const table = api.slice(
    api.indexOf('const _USDA_NUTRIENT_MAP = {'),
    api.indexOf('\n};', api.indexOf('const _USDA_NUTRIENT_MAP = {')) + 3,
  );
  const sig = '  _mapProduct(item, servingSize) {';
  const start = api.indexOf(sig) + sig.length;
  const end = api.indexOf('\n  },\n', start);
  assert.ok(start > sig.length && end > start, 'USDA mapper extractable');
  return new Function('Nutrition', `${table}\nreturn { _mapProduct(item, servingSize) { ${api.slice(start, end)}\n} };`)(Nutrition);
}

function offMapper() {
  const table = api.slice(api.indexOf('const _OFF_NUTRIENTS = ['), api.indexOf('];', api.indexOf('const _OFF_NUTRIENTS = [')) + 2);
  const registry = api.slice(api.indexOf('const _OFF_INFO_MAX'), api.indexOf('const API = {'));
  const sig = '  _mapOFFProduct(p, { full = false } = {}) {';
  const start = api.indexOf(sig) + sig.length;
  const end = api.indexOf('\n  }\n', start);
  assert.ok(start > sig.length && end > start, 'OFF mapper extractable');
  const make = new Function(
    'offProductName', '_getOffSearchLanguage', 'localStorage', 'Nutrition',
    'asSoldNutriments', '_extFetch', 'settingPrefix',
    `${table}\n${registry}\nreturn { _mapOFFProduct(p, { full = false } = {}) { ${api.slice(start, end)}\n} };`,
  );
  return make(() => 'Test', () => 'en', { getItem: () => null }, Nutrition,
    () => ({}), async () => ({ ok: false }), () => 'wl_');
}

test('the five added nutrients are built-in, translated and opt-in', () => {
  const expected = {
    iodine: 'mcg', selenium: 'mcg', copper: 'mg', biotin: 'mcg', 'pantothenic-acid': 'mg',
  };
  for (const [id, unit] of Object.entries(expected)) {
    const nutrient = NUTRIMENTS.find((n) => n.id === id);
    assert.ok(nutrient, `missing NUTRIMENTS entry ${id}`);
    assert.equal(nutrient.unit, unit, id);
    assert.equal(nutrient.default, false, id);
    for (const lang of ['en', 'ru']) {
      const dict = JSON.parse(read(`src/i18n/${lang}.json`));
      assert.equal(typeof dict.nutriments[id], 'string', `${lang} label for ${id}`);
      assert.ok(dict.nutriments[id].trim(), `${lang} label for ${id}`);
    }
  }
});

test('USDA imports convert the new nutrient IDs to our keys and units', () => {
  const mapped = usdaMapper()._mapProduct({
    fdcId: 1,
    description: 'Test food',
    servingSize: 100,
    servingSizeUnit: 'g',
    foodNutrients: [
      { nutrientId: 1100, value: 150 },  // iodine, mcg
      { nutrientId: 1103, value: 70 },   // selenium, mcg
      { nutrientId: 1098, value: 1.5 },  // copper, mg
      { nutrientId: 1176, value: 40 },   // biotin, mcg
      { nutrientId: 1170, value: 5 },    // pantothenic acid, mg
    ],
  }, 100);
  assert.equal(mapped.nutrition.iodine, 150);
  assert.equal(mapped.nutrition.selenium, 70);
  assert.equal(mapped.nutrition.copper, 1.5);
  assert.equal(mapped.nutrition.biotin, 40);
  assert.equal(mapped.nutrition['pantothenic-acid'], 5);
});

test('OFF imports convert the new nutrients and flag only the values OFF actually has', () => {
  const mapped = offMapper()._mapOFFProduct({
    code: '1',
    product_name_en: 'Test food',
    nutrition_data_per: '100g',
    nutriments: {
      'energy-kcal_100g': 100,
      iodine_100g: 0.00015,
      selenium_100g: 0.00007,
      copper_100g: 0.0015,
      biotin_100g: 0.00004,
      'pantothenic-acid_100g': 0.005,
    },
  });
  assert.equal(mapped.nutrition.iodine, 150);
  assert.equal(mapped.nutrition.selenium, 70);
  assert.equal(mapped.nutrition.copper, 1.5);
  assert.equal(mapped.nutrition.biotin, 40);
  assert.equal(mapped.nutrition['pantothenic-acid'], 5);
  for (const id of ['iodine', 'selenium', 'copper', 'biotin', 'pantothenic-acid']) {
    assert.ok(mapped._offPresent.includes(id), `${id} is present`);
  }
  assert.ok(!mapped._offPresent.includes('zinc'), 'a missing nutrient is not claimed as present');
});

test('the new nutrients scale like the rest of a recipe or diary item', () => {
  const total = Nutrition.calculate({ nutrition: { calories: 100, iodine: 50, selenium: 20, copper: 1, biotin: 10, 'pantothenic-acid': 2 }, quantity: 2 });
  assert.equal(total.iodine, 100);
  assert.equal(total.selenium, 40);
  assert.equal(total.copper, 2);
  assert.equal(total.biotin, 20);
  assert.equal(total['pantothenic-acid'], 4);
});
