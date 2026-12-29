/**
 * The fasting widget awaits data before attaching its visibility listener.
 * Svelte 5 throws lifecycle_outside_component when onDestroy() is called after
 * those awaits, so cleanup must be registered synchronously at setup.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../src/components/diary/FastingWidget.svelte', import.meta.url), 'utf8');

test('FastingWidget registers visibility cleanup outside async onMount', () => {
  const start = source.indexOf('onMount(async () => {');
  assert.ok(start >= 0, 'onMount block missing');
  const end = source.indexOf('\n  });', start);
  assert.ok(end > start, 'could not find the end of the onMount block');
  assert.doesNotMatch(
    source.slice(start, end),
    /onDestroy\(/,
    'onDestroy inside async onMount throws lifecycle_outside_component',
  );
  assert.match(source, /^  onDestroy\(\(\) => \{/m, 'onDestroy must be registered synchronously');
});
