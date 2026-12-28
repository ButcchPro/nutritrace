import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { missingOmegaFields } from '../src/lib/omega-card.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const trace = read('src/components/ai/Trace.svelte');

test('a supplement that names EPA or DHA must include the combined epa-dha field', () => {
  const missing = missingOmegaFields({
    name: 'Омега-3 капсула (EPA 300 мг / DHA 600 мг)',
    notes: '1 softgel capsule',
    nutrition: { calories: 10, fat: 1 },
  });
  assert.deepEqual(missing, ['epa-dha']);
});

test('the combined field satisfies both EPA and DHA mentions', () => {
  const missing = missingOmegaFields({
    name: 'Omega-3 capsule',
    brand: 'EPA DHA',
    nutrition: { 'epa-dha': 900 },
  });
  assert.deepEqual(missing, []);
});

test('a generic omega-3 name alone does not require a value', () => {
  const missing = missingOmegaFields({
    name: 'Omega-3 fish oil softgel',
    notes: '1 softgel',
    nutrition: { calories: 15 },
  });
  assert.deepEqual(missing, []);
});

test('an ALA mention requires the ala field', () => {
  const missing = missingOmegaFields({
    name: 'Flaxseed oil',
    notes: 'ALA 1 g per serving',
    nutrition: { calories: 120 },
  });
  assert.deepEqual(missing, ['ala']);
});

test('the propose_food handler rejects cards with missing omega fields', () => {
  const start = trace.indexOf("case 'propose_food': {");
  const end = trace.indexOf('default:', start);
  assert.ok(start > 0 && end > start, 'propose_food handler is present');
  const handler = trace.slice(start, end);
  assert.match(handler, /missingOmegaFields\(/);
  assert.match(handler, /nutrition\["epa-dha"\]/);
  assert.match(handler, /Never put these amounts only in the name or notes/);
});

test('the Trace prompt reminds supplement cards to fill the omega fields', () => {
  assert.match(trace, /For fish-oil or omega-3 supplements/);
  assert.match(trace, /put the combined EPA\+DHA amount in epa-dha and ALA in ala \(both mg\)/);
});
