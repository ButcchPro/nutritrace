import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeName, isConfidentNameMatch, tierRank, pickConfidentUsdaMatch,
  findSingleExactMatch, mergeCandidates, amountInUsdaUnit, scaleNutrition,
} from '../src/lib/usda-match.js';

test('normalizeName lowercases, trims and collapses spaces', () => {
  assert.equal(normalizeName('  Fried   EGGS '), 'fried eggs');
});

test('confidence folds plurals and drops units, numbers and filler words', () => {
  assert.equal(isConfidentNameMatch('Fried Eggs', 'Egg, whole, cooked, fried'), true);
  assert.equal(isConfidentNameMatch('Walnuts', 'Walnuts, english'), true);
  assert.equal(isConfidentNameMatch('Raisins', 'Raisins, seedless'), true);
  assert.equal(isConfidentNameMatch('Black coffee 250 ml', 'Coffee, brewed'), false);
  assert.equal(isConfidentNameMatch('Black bread', 'Bread, whole-wheat'), false);
  assert.equal(isConfidentNameMatch('the 250 g apple', 'Apple, raw'), true);
});

test('tier order matches the existing USDA ranking', () => {
  assert.ok(tierRank('Foundation') < tierRank('SR Legacy'));
  assert.ok(tierRank('SR Legacy') < tierRank('Survey (FNDDS)'));
  assert.ok(tierRank('Survey (FNDDS)') < tierRank('Branded'));
  assert.ok(tierRank('Branded') < tierRank('Experimental'));
  assert.equal(tierRank('unknown'), 5);
});

test('pickConfidentUsdaMatch prefers the best data type', () => {
  const items = [
    { name: 'Walnuts, black, dried', dataType: 'Branded' },
    { name: 'Walnuts, english', dataType: 'SR Legacy' },
  ];
  assert.equal(pickConfidentUsdaMatch('Walnuts', items).name, 'Walnuts, english');
  assert.equal(pickConfidentUsdaMatch('Black coffee', items), null);
});

test('findSingleExactMatch returns the only exact hit, never an ambiguous or absent one', () => {
  const sources = { local: [{ name: 'Apple' }], off: [{ name: 'Apple' }], usda: [] };
  assert.equal(findSingleExactMatch('apple', sources), null);
  sources.off = [{ name: 'Apple juice' }];
  assert.equal(findSingleExactMatch('apple', sources).source, 'local');
  assert.equal(findSingleExactMatch('banana', sources), null);
});

test('mergeCandidates caps per source first, then fills in source order', () => {
  const mk = (source, n) => Array.from({ length: n }, (_, i) => ({ source, name: `${source}-${i}` }));
  const out = mergeCandidates({ local: mk('local', 4), usda: mk('usda', 3), off: mk('off', 3) }, 'x');
  assert.deepEqual(out.map(c => c.name), ['local-0', 'local-1', 'usda-0', 'usda-1', 'off-0']);
  const exact = mergeCandidates(
    { local: [{ source: 'local', name: 'x' }], off: [{ source: 'off', name: 'x' }], usda: [] },
    'X',
  );
  assert.deepEqual(exact.map(c => c.source), ['local', 'off']);
});

test('amountInUsdaUnit carries compatible amounts and rejects unconvertible ones', () => {
  assert.deepEqual(amountInUsdaUnit({ portion: 30, unit: 'g', quantity: 1 }, { unit: 'g' }), { amount: 30, unit: 'g' });
  assert.deepEqual(amountInUsdaUnit({ portion: 30, unit: 'g', quantity: 1.5 }, { unit: 'g' }), { amount: 45, unit: 'g' });
  assert.deepEqual(amountInUsdaUnit({ portion: 250, unit: 'ml' }, { unit: 'g' }), { amount: 250, unit: 'g' });
  assert.deepEqual(
    amountInUsdaUnit({ portion: 2, unit: 'piece', quantity: 1, alt_units: [{ abbr: 'piece', grams: 2.5 }] }, { unit: 'g' }),
    { amount: 5, unit: 'g' },
  );
  assert.equal(amountInUsdaUnit({ portion: 2, unit: 'piece', quantity: 1 }, { unit: 'g' }), null);
  assert.equal(amountInUsdaUnit({ portion: 30, unit: 'g' }, { unit: 'ml' }), null);
  assert.deepEqual(amountInUsdaUnit({ portion: 30, unit: 'g', density_g_ml: 1.2 }, { unit: 'ml' }), { amount: 25, unit: 'ml' });
});

test('scaleNutrition scales numbers for the consumed portion and keeps metadata', () => {
  const derived = { salt: true };
  const src = { calories: 299, proteins: 3.07, _derived: derived };
  const out = scaleNutrition(src, 0.3);
  assert.equal(out.calories, 89.7);
  assert.equal(out.proteins, 0.921);
  assert.equal(out._derived, derived);
  assert.equal(src.calories, 299, 'the source object stays unchanged');
  assert.equal(scaleNutrition(src, 1), src);
});
