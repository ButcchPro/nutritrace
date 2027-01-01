import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isMobileChatDevice, shouldSendOnEnter } from '../src/lib/trace-enter-key.js';

const trace = readFileSync(new URL('../src/components/ai/Trace.svelte', import.meta.url), 'utf8');

test('mobile devices are detected from phone/tablet UA or a small coarse pointer', () => {
  assert.equal(isMobileChatDevice({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148' }), true);
  assert.equal(isMobileChatDevice({ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile' }), true);
  assert.equal(isMobileChatDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }), false);
  assert.equal(isMobileChatDevice({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', coarseSmall: true }), true);
  assert.equal(isMobileChatDevice({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', coarseSmall: false }), false);
  assert.equal(isMobileChatDevice({ native: true, userAgent: 'desktop' }), true);
});

test('Return is newline on mobile and Enter still sends on desktop web', () => {
  const enter = { key: 'Enter', shiftKey: false };
  const shiftEnter = { key: 'Enter', shiftKey: true };
  assert.equal(shouldSendOnEnter(enter, true), false);
  assert.equal(shouldSendOnEnter(shiftEnter, true), false);
  assert.equal(shouldSendOnEnter(enter, false), true);
  assert.equal(shouldSendOnEnter(shiftEnter, false), false);
  assert.equal(shouldSendOnEnter({ key: 'a' }, false), false);
});

test('Trace delegates Enter handling to the desktop/mobile policy', () => {
  assert.match(trace, /if \(!shouldSendOnEnter\(e, isMobileChatDevice\(\{ native: isNative \}\)\)\) return;/);
  assert.match(trace, /if \(!shouldSendOnEnter[\s\S]*?e\.preventDefault\(\);\s*send\(\);/);
});

test('the paper-plane button remains the explicit send action', () => {
  assert.match(trace, /<textarea[\s\S]*?on:keydown=\{onKey\}[\s\S]*?<\/textarea>/);
  assert.match(trace, /<button class="ai-send-btn"[^>]*on:click=\{send\}[^>]*disabled=\{loading \|\| \(!input\.trim\(\) && !attachedImage\)\}[^>]*>/);
  assert.match(trace, /<span class="material-symbols-rounded">send<\/span>/);
});
