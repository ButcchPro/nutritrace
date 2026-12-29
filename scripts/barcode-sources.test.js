import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { normalizeBarcode, canonicalGtin, sameBarcode } from '../src/lib/barcode.js';
import { lookupBarcodeFood } from '../src/lib/barcode-lookup.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('barcode normalization widens UPC-A to EAN-13 and compares on GTIN-14', () => {
  assert.equal(normalizeBarcode('049000037291'), '0049000037291');
  assert.equal(normalizeBarcode(' 0049 0000-37291 '), '0049000037291');
  assert.equal(canonicalGtin('0049000037291'), '00049000037291');
  assert.equal(sameBarcode('049000037291', '0049000037291'), true);
  assert.equal(sameBarcode('00049000037291', '0049000037291'), true);
  assert.equal(sameBarcode('049000037291', '049000037292'), false);
  assert.equal(normalizeBarcode('not-a-number'), 'not-a-number');
});

test('barcode lookup tries OFF first and falls back to USDA with the scanned GTIN', async () => {
  const calls = [];
  const api = { async lookupBarcode(code) { calls.push(['off', code]); return null; } };
  const usda = { async lookupBarcode(code, key) {
    calls.push(['usda', code, key]);
    return { name: 'Branded oats', barcode: 'fdcId_123', nutrition: { calories: 380 } };
  } };
  const { food, source } = await lookupBarcodeFood('049000037291', {
    api, usda, offEnabled: true, usdaEnabled: true, usdaApiKey: 'free-key',
  });
  assert.deepEqual(calls, [
    ['off', '0049000037291'],
    ['usda', '0049000037291', 'free-key'],
  ]);
  assert.equal(source, 'usda');
  assert.equal(food.barcode, '0049000037291', 'the local catalogue keys on the scanned barcode');
  assert.equal(food._fdcId, undefined);
  assert.equal(food._barcodeSource, 'usda');
  assert.equal(food.nutrition.calories, 380);
});

test('OFF hit wins and USDA is not called; disabled sources are not called', async () => {
  const calls = [];
  const api = { async lookupBarcode() { calls.push('off'); return { name: 'OFF food' }; } };
  const usda = { async lookupBarcode() { calls.push('usda'); return { name: 'USDA food' }; } };
  const off = await lookupBarcodeFood('1234567890128', {
    api, usda, usdaEnabled: true, usdaApiKey: 'key',
  });
  assert.equal(off.source, 'off');
  assert.equal(off.food._barcodeSource, 'off');
  assert.deepEqual(calls, ['off']);

  const disabled = await lookupBarcodeFood('1234567890128', {
    api: { async lookupBarcode() { calls.push('off-disabled'); return { name: 'x' }; } },
    usda: { async lookupBarcode() { calls.push('usda-disabled'); return { name: 'x' }; } },
    offEnabled: false, usdaEnabled: true, usdaApiKey: '',
  });
  assert.equal(disabled.food, null);
  assert.deepEqual(calls, ['off']);
});

test('USDA-only lookup works when OFF is disabled', async () => {
  const calls = [];
  const { food, source } = await lookupBarcodeFood('049000037291', {
    api: { async lookupBarcode() { calls.push('off'); return { name: 'should not be used' }; } },
    usda: { async lookupBarcode(code) { calls.push('usda:' + code); return { name: 'USDA only' }; } },
    offEnabled: false, usdaEnabled: true, usdaApiKey: 'key',
  });
  assert.equal(source, 'usda');
  assert.equal(food.name, 'USDA only');
  assert.deepEqual(calls, ['usda:0049000037291']);
});

test('USDA lookup keeps the mapped product but swaps its fdcId_ pseudo-barcode for the GTIN', () => {
  const api = read('src/lib/api.js');
  assert.match(api, /sameBarcode\(f\.gtinUpc, normalized\)/);
  assert.match(api, /return \{ \.\.\.this\._mapProduct\(match, ss\), barcode: normalized, _barcodeSource: 'usda' \};/);
  assert.match(api, /if \(!\/\^\\d\{8,14\}\$\/\.test\(normalized\)\) return \{ found: false \};/);
});

test('both scanners use the shared free lookup order', () => {
  const foods = read('src/routes/Foods.svelte');
  const meal = read('src/routes/MealEditor.svelte');
  const editor = read('src/routes/FoodEditor.svelte');
  assert.match(foods, /lookupBarcodeFood\(code, \{[\s\S]{0,220}usdaEnabled: \$usdaEnabled/);
  assert.match(foods, /offEnabled: \$offEnabled/);
  assert.match(meal, /lookupBarcodeFood\(code, \{[\s\S]{0,220}usdaEnabled: \$usdaEnabled/);
  assert.match(meal, /sameBarcode\(f\.barcode, code\)/);
  assert.match(editor, /lookupBarcodeFood\(food\.barcode, \{[\s\S]{0,220}usdaEnabled: \$usdaEnabled/);
  assert.match(editor, /lookupProductMeta\(\)/);
  assert.match(editor, /API\.lookupBarcodeMetadata\(food\.barcode\)/);
  assert.match(editor, /https:\/\/www\.gs1\.org\/services\/verified-by-gs1/);
});

test('the identity fallback fills only empty name and brand fields', () => {
  const editor = read('src/routes/FoodEditor.svelte');
  assert.match(editor, /if \(!String\(food\.name \|\| ''\)\.trim\(\) && meta\.title\) \{ food\.name = meta\.title; filled\+\+; \}/);
  assert.match(editor, /if \(!String\(food\.brand \|\| ''\)\.trim\(\) && meta\.brand\) \{ food\.brand = meta\.brand; filled\+\+; \}/);
  assert.match(editor, /ui_food_editor\.meta\.source_note/);
  assert.match(editor, /https:\/\/www\.upcitemdb\.com\//);
});
