/**
 * Trace's launcher is now an inline Bento cell, not a floating button.
 * The chat panel still sits above every fixed backdrop when open.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const relFromSrc = (f) => relative(SRC, f).split(sep).join('/');
const trace = readFileSync(join(SRC, 'components/ai/Trace.svelte'), 'utf8');
const launcher = readFileSync(join(SRC, 'components/ai/TraceBentoButton.svelte'), 'utf8');
const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });

const panelRule = trace.slice(trace.indexOf('  .ai-panel {'), trace.indexOf('}', trace.indexOf('  .ai-panel {')));
const panelZ = Number((panelRule.match(/z-index: (\d+);/) || [])[1]);

test('the Bento Trace launcher is inline, not a floating FAB', () => {
  assert.doesNotMatch(trace, /class="ai-fab"/);
  assert.doesNotMatch(trace, /position:\s*fixed;[\s\S]{0,180}\.ai-fab/);
  assert.match(launcher, /class="trace-bento-btn"/);
  assert.doesNotMatch(launcher, /position:\s*fixed/);
});

test('the Trace chat panel sits above page chrome but below dialogs and sheets', () => {
  assert.ok(Number.isFinite(panelZ), 'the panel declares a z-index');
  assert.ok(panelZ > 50, `above the bottom dock (${panelZ})`);
  assert.ok(panelZ < 90, `below the lowest dialog/sheet layer (${panelZ})`);
});

const NOT_LAYERS = [
    // The widget rail slide-in on a wide screen, not a layer over the phone UI.
    'routes/Diary.svelte .diary-right-col-overlay',
    // Trace's own backdrop is paired with its panel; it is not a separate
    // dialog layer that should sit above the chat.
    'components/ai/Trace.svelte .ai-backdrop',
];

test('no sheet or dialog backdrop sits below the Trace panel', () => {
  const below = [];
  for (const f of walk(SRC).filter((x) => x.endsWith('.svelte'))) {
    const s = readFileSync(f, 'utf8');
    const style = s.slice(s.lastIndexOf('<style'));
    for (const m of style.matchAll(/\.([\w-]*(?:backdrop|overlay))[^{}]*\{([^}]*)\}/g)) {
      const z = Number((m[2].match(/z-index: (\d+);/) || [])[1]);
      if (!Number.isFinite(z) || !/position: fixed/.test(m[2])) continue;
      const where = `${relFromSrc(f)} .${m[1]}`;
      if (NOT_LAYERS.includes(where)) continue;
      if (z <= panelZ) below.push(`${relFromSrc(f)} .${m[1]} z=${z}`);
    }
  }
  assert.deepEqual(below, []);
});
