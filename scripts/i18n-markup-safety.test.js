import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('the unit warning keeps translated markup separate from food-supplied values', () => {
  const foods = read('src/routes/Foods.svelte');
  assert.doesNotMatch(foods, /\{@html[^\n]*ui_foods\.unit_warning/);
  assert.match(foods, /_promptBasis = promptFood/);
  assert.match(foods, /promptFood\.nutrition_basis === 'g' \|\| promptFood\.nutrition_basis === 'ml'/);
  assert.match(foods, /\$warnUnitMismatch && \(_promptBasis === 'g' \|\| _promptBasis === 'ml'\)/);
  assert.match(foods, /ui_foods\.unit_warning_before/);
  assert.match(foods, /<strong>\{\$_\(['"]ui_foods\.unit_warning_strong['"]\)\}<\/strong>/);
  assert.match(foods, /ui_foods\.unit_warning_after/);
});

test('Trace quick-calorie proposals use the canonical sentinel and localize its title', () => {
  const trace = read('src/components/ai/Trace.svelte');
  assert.doesNotMatch(trace, /'Estimated meal'/);
  assert.ok(trace.includes("const name = (typeof args?.name === 'string' ? args.name.trim().slice(0, 60) : '') || 'Quick Calories';"));
  assert.ok(trace.includes("_pendingProposal.name === 'Quick Calories' ? $_('diary.quick_calories.default_name') : _pendingProposal.name"));
});
