import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NUTRIMENTS, Nutrition } from '../src/lib/nutrition.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const editor = read('src/routes/FoodEditor.svelte');

test('Omega-3 (EPA+DHA) is one built-in milligram nutrient, distinct from total PUFA', () => {
  const n = NUTRIMENTS.find(x => x.id === 'epa-dha');
  assert.ok(n, 'epa-dha must be a built-in nutrient');
  assert.equal(n.label, 'Omega-3 (EPA+DHA)');
  assert.equal(n.unit, 'mg');
  assert.equal(n.category, 'macro');
  assert.equal(n.default, true);
  assert.equal(n.dv, null);
  assert.ok(NUTRIMENTS.some(x => x.id === 'polyunsaturated-fat'));
  assert.equal(NUTRIMENTS.some(x => x.id === 'epa' || x.id === 'dha'), false,
    'the chosen design stores one combined field, not two');
});

test('the editor shows the field, scans it in mg and scales it like other nutrients', () => {
  assert.match(editor, /'epa-dha': ''/);
  assert.match(editor, /epa-dha \(mg, combined EPA \+ DHA; add them together if the label lists both\)/);
  const item = Nutrition.calculate({ nutrition: { calories: 100, 'epa-dha': 500 }, quantity: 2 });
  assert.equal(item['epa-dha'], 1000);
});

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
  const body = api.slice(start, end);
  return new Function('Nutrition', `${table}\nreturn { _mapProduct(item, servingSize) { ${body}\n} };`)(Nutrition);
}

function offMapper() {
  const table = api.slice(
    api.indexOf('const _OFF_NUTRIENTS = ['),
    api.indexOf('];', api.indexOf('const _OFF_NUTRIENTS = [')) + 2,
  );
  const registry = api.slice(api.indexOf('const _OFF_INFO_MAX'), api.indexOf('const API = {'));
  const sig = '  _mapOFFProduct(p, { full = false } = {}) {';
  const start = api.indexOf(sig) + sig.length;
  const end = api.indexOf('\n  }\n', start);
  assert.ok(start > sig.length && end > start, 'OFF mapper extractable');
  const body = api.slice(start, end);
  const make = new Function(
    'offProductName', '_getOffSearchLanguage', 'localStorage', 'Nutrition',
    'asSoldNutriments', '_extFetch', 'settingPrefix',
    `${table}\n${registry}\nreturn { _mapOFFProduct(p, { full = false } = {}) { ${body}\n} };`,
  );
  return make(() => 'Test fish oil', () => 'en', { getItem: () => null }, Nutrition,
    () => ({}), async () => ({ ok: false }), () => 'wl_');
}

test('USDA EPA and DHA are accumulated in mg, not total PUFA', () => {
  const mapped = usdaMapper()._mapProduct({
    description: 'Test fish', fdcId: 1,
    foodNutrients: [
      { nutrientId: 1278, value: 0.5 }, // EPA, g
      { nutrientId: 1272, value: 0.25 }, // DHA, g
    ],
  }, 100);
  assert.equal(mapped.nutrition['epa-dha'], 750);
  assert.equal(mapped.nutrition['polyunsaturated-fat'], undefined);
});

test('OFF EPA and DHA are accumulated in mg and recorded as present', () => {
  const mapped = offMapper()._mapOFFProduct({
    product_name: 'Test fish oil', code: '1', nutrition_data_per: '100g',
    nutriments: {
      'energy-kcal_100g': 900,
      'eicosapentaenoic-acid_100g': 0.5,
      'docosahexaenoic-acid_100g': 0.25,
    },
  });
  assert.equal(mapped.nutrition['epa-dha'], 750);
  assert.ok(mapped._offPresent.includes('epa-dha'));
});

test('OFF prepared values also accumulate EPA and DHA', () => {
  const mapped = offMapper()._mapOFFProduct({
    product_name: 'Test fish oil', code: '2',
    nutrition_data_per: '100g', nutrition_data_prepared_per: '100g',
    nutriments: {
      'eicosapentaenoic-acid_prepared_100g': 0.5,
      'docosahexaenoic-acid_prepared_100g': 0.25,
    },
  });
  assert.equal(mapped._offPreparedOnly, true);
  assert.equal(mapped._offPrepared.nutrition['epa-dha'], 750);
  assert.ok(mapped._offPrepared.present.includes('epa-dha'));
});

test('Trace is told the combined EPA+DHA field is stored in mg', () => {
  const trace = read('src/components/ai/Trace.svelte');
  assert.match(trace, /epa-dha is the combined EPA\+DHA amount in \*\*mg\*\*, not grams\./);
});

test('Omega-3 ALA is a built-in milligram nutrient', () => {
  const n = NUTRIMENTS.find(x => x.id === 'ala');
  assert.ok(n, 'ala must be a built-in nutrient');
  assert.equal(n.label, 'Omega-3 ALA');
  assert.equal(n.unit, 'mg');
  assert.equal(n.category, 'macro');
  assert.equal(n.default, true);
});

test('the editor and Trace know ALA is stored in mg', () => {
  assert.match(editor, /\bala: ''/);
  assert.match(editor, /ala \(mg, alpha-linolenic acid\)/);
  const trace = read('src/components/ai/Trace.svelte');
  assert.match(trace, /ala is ALA \(alpha-linolenic acid\) in \*\*mg\*\*, not grams\./);
});

test('USDA ALA prefers the specific ALA row over the generic 18:3 fallback', () => {
  const mapper = usdaMapper();
  const specific = mapper._mapProduct({
    description: 'Test', fdcId: 1,
    foodNutrients: [
      { nutrientId: 1270, value: 9.08 }, // generic 18:3, g
      { nutrientId: 1404, value: 0.5 },  // specific ALA, g
    ],
  }, 100);
  assert.equal(specific.nutrition.ala, 500);
  assert.equal('__ala_18_3' in specific.nutrition, false);
  const fallback = mapper._mapProduct({
    description: 'Test', fdcId: 2,
    foodNutrients: [{ nutrientId: 1270, value: 9.08 }],
  }, 100);
  assert.equal(fallback.nutrition.ala, 9080);
  assert.equal('__ala_18_3' in fallback.nutrition, false);
});

test('OFF ALA is read from alpha-linolenic-acid in mg', () => {
  const mapped = offMapper()._mapOFFProduct({
    product_name: 'Test', code: '3', nutrition_data_per: '100g',
    nutriments: { 'energy-kcal_100g': 100, 'alpha-linolenic-acid_100g': 0.5 },
  });
  assert.equal(mapped.nutrition.ala, 500);
  assert.ok(mapped._offPresent.includes('ala'));
});
