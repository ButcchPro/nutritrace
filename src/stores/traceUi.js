import { writable } from 'svelte/store';

// Trace is mounted once in App.svelte. Bento cells open it through these
// requests instead of rendering a floating action button on top of content.
export const tracePanelRequest = writable(0);
export const traceHoldRequest = writable(null);
export const traceUnread = writable(false);

export function openTrace() {
  tracePanelRequest.update(n => n + 1);
}

export function requestTraceHold(kind, options = {}) {
  traceHoldRequest.set({
    kind,
    commit: options.commit !== false,
    cancel: !!options.cancel,
    at: Date.now(),
  });
}
