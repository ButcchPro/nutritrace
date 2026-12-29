import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { normalizeMetaCode, metadataFromUpcItemDb } from '../server/lib/barcode-metadata.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('metadata lookup accepts only numeric UPC/EAN/GTIN codes', () => {
  assert.equal(normalizeMetaCode('049000037291'), '0049000037291');
  assert.equal(normalizeMetaCode(' 4002293 401102 '), '4002293401102');
  assert.equal(normalizeMetaCode('12345670'), '12345670');
  assert.equal(normalizeMetaCode('1234567'), null);
  assert.equal(normalizeMetaCode('123456789012345'), null);
  assert.equal(normalizeMetaCode('not-a-barcode'), null);
});

test('UPCitemdb response is reduced to cleaned title and brand only', () => {
  const meta = metadataFromUpcItemDb({ items: [{
    title: '  Branded oats\n  family pack  ', brand: '  Acme\u0000  ',
    nutrition: { calories: 1 }, offers: [{ price: 2 }],
  }] });
  assert.deepEqual(meta, { title: 'Branded oats family pack', brand: 'Acme' });
  assert.equal(metadataFromUpcItemDb({ items: [] }), null);
  assert.equal(metadataFromUpcItemDb({ code: 'NOT_FOUND' }), null);
  assert.equal(metadataFromUpcItemDb({ items: [{ description: 'no title' }] }), null);
});

test('metadata fields are length-capped', () => {
  const meta = metadataFromUpcItemDb({ items: [{ title: 'x'.repeat(200), brand: 'y'.repeat(100) }] });
  assert.equal(meta.title.length, 160);
  assert.equal(meta.brand.length, 80);
});

test('metadata route is authenticated, fixed-host, validated and rate-limited', () => {
  const route = read('server/routes/barcode.js');
  const index = read('server/index.js');
  assert.match(route, /router\.use\(requireAuth\)/);
  assert.match(route, /makeRateLimiter\(\{ max: 6, windowMs: 60_000, label: 'barcode-meta' \}\)/);
  assert.match(route, /const UPCITEMDB_LOOKUP = 'https:\/\/api\.upcitemdb\.com\/prod\/trial\/lookup'/);
  assert.match(route, /normalizeMetaCode\(req\.query\.code\)/);
  assert.match(route, /fetchChecked\([\s\S]{0,400}\{ maxRedirects: 0 \}/);
  assert.match(route, /metadataFromUpcItemDb\(data\)/);
  assert.doesNotMatch(route, /nutrition/i, 'the metadata route never handles nutrition');
  assert.match(index, /import barcodeRoutes from '\.\/routes\/barcode\.js'/);
  assert.match(index, /router\.use\('\/api\/barcode',\s+barcodeRoutes\)/);
  assert.ok(index.indexOf("router.use('/api/barcode'") > index.indexOf('router.use(authenticate)'));
});

test('client metadata call uses the authenticated server endpoint', () => {
  const api = read('src/lib/api.js');
  assert.match(api, /async lookupBarcodeMetadata\(code\)/);
  assert.match(api, /return _NtApiHttp\.get\('\/api\/barcode\/metadata\?code=' \+ encodeURIComponent\(normalized\)\);/);
  assert.doesNotMatch(api, /api\.upcitemdb\.com\/prod\/trial\/lookup\?upc=/, 'the provider URL stays on the server');
});

test('new barcode strings exist in both locales', () => {
  const en = JSON.parse(read('src/i18n/en.json'));
  const ru = JSON.parse(read('src/i18n/ru.json'));
  for (const key of ['lookup', 'loading', 'source_note', 'gs1', 'offline']) {
    assert.ok(en.ui_food_editor.meta[key]);
    assert.ok(ru.ui_food_editor.meta[key]);
  }
  for (const key of [
    'barcode_not_found', 'scan_filled', 'scan_no_values', 'scan_no_local_sources',
    'meta_empty', 'meta_filled', 'meta_already_filled', 'meta_limit', 'meta_failed',
  ]) {
    assert.ok(en.ui_food_editor.toast[key]);
    assert.ok(ru.ui_food_editor.toast[key]);
  }
  assert.ok(en.ui_foods.toast.barcode_not_found);
  assert.ok(ru.ui_foods.toast.barcode_not_found);
});
