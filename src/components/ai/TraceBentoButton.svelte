<script>
  import { onDestroy } from 'svelte';
  import { _ } from 'svelte-i18n';
  import TraceFace from './TraceFace.svelte';
  import { aiEffectivelyEnabled, quickLogEnabled } from '../../stores/settings.js';
  import { openTrace, requestTraceHold, traceUnread } from '../../stores/traceUi.js';

  export let variant = 'cell'; // 'cell' (legacy Bento cell) | 'header' (page header)

  const HOLD_MS = 700;
  const CANCEL_RADIUS_PX = 100;
  let holdTimer = null;
  let holdStarted = false;
  let cancelPreview = false;
  let suppressClick = false;
  let startX = 0;
  let startY = 0;
  let centerX = 0;
  let centerY = 0;

  function clearHold() {
    if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
  }

  function beginHold(e) {
    if (e.button != null && e.button !== 0) return;
    holdStarted = false;
    cancelPreview = false;
    suppressClick = false;
    startX = e.clientX;
    startY = e.clientY;
    const rect = e.currentTarget.getBoundingClientRect();
    centerX = rect.left + rect.width / 2;
    centerY = rect.top + rect.height / 2;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    if ($quickLogEnabled && $aiEffectivelyEnabled) {
      holdTimer = setTimeout(() => {
        holdTimer = null;
        holdStarted = true;
        requestTraceHold('start');
      }, HOLD_MS);
    }
  }

  function moveHold(e) {
    if (!holdStarted) {
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 6) clearHold();
      return;
    }
    const next = Math.hypot(e.clientX - centerX, e.clientY - centerY) > CANCEL_RADIUS_PX;
    if (next !== cancelPreview) {
      cancelPreview = next;
      requestTraceHold('preview', { cancel: next });
    }
  }

  function endHold(e) {
    clearHold();
    if (holdStarted) {
      requestTraceHold('stop', { commit: !cancelPreview });
      suppressClick = true;
    }
    holdStarted = false;
    cancelPreview = false;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
  }

  function cancelHold() {
    clearHold();
    if (holdStarted) {
      requestTraceHold('cancel');
      suppressClick = true;
    }
    holdStarted = false;
    cancelPreview = false;
  }

  function clickTrace() {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    openTrace();
  }

  onDestroy(clearHold);
</script>

{#if $aiEffectivelyEnabled}
  <button
    type="button"
    data-no-pull-sync
    class="trace-bento-btn"
    class:header={variant === 'header'}
    class:recording={holdStarted}
    class:cancel-preview={cancelPreview}
    on:pointerdown={beginHold}
    on:pointermove={moveHold}
    on:pointerup={endHold}
    on:pointercancel={cancelHold}
    on:click={clickTrace}
    aria-label={holdStarted
      ? (cancelPreview ? $_('trace.fab.release_to_cancel') : $_('trace.fab.recording_release'))
      : $_('trace.fab.open_with_voice_hint')}
    title={$quickLogEnabled ? $_('trace.fab.tap_chat_hold_voice') : $_('trace.fab.open_short')}
  >
    <span class="trace-bento-icon">
      {#if holdStarted}
        <span class="material-symbols-rounded trace-mic" aria-hidden="true">mic</span>
      {:else}
        <TraceFace size={variant === 'header' ? 28 : 34} />
      {/if}
    </span>
    {#if $traceUnread}
      <span class="trace-unread-dot" aria-hidden="true"></span>
    {/if}
  </button>
{/if}

<style>
  .trace-bento-btn {
    position: relative;
    width: 100%;
    aspect-ratio: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border-radius: var(--radius-md);
    border: 1px solid var(--border);
    background: var(--surface-1);
    color: var(--assistant-color);
    cursor: pointer;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-tap-highlight-color: transparent;
    transition: background var(--dur-fast), border-color var(--dur-fast), transform var(--dur-fast);
  }
  .trace-bento-btn:hover { background: var(--surface-2); }
  .trace-bento-btn:active { transform: scale(0.97); }
  .trace-bento-btn.recording {
    background: var(--danger);
    border-color: var(--danger);
    color: #fff;
  }
  .trace-bento-btn.cancel-preview {
    background: var(--surface-3);
    border-color: var(--border);
    color: var(--text-3);
  }
  .trace-bento-btn.header {
    width: 40px;
    height: 40px;
    aspect-ratio: auto;
    flex-shrink: 0;
    border-radius: var(--radius-md);
  }
  .trace-bento-icon {
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .trace-mic { font-size: 22px; }
  .trace-unread-dot {
    position: absolute;
    top: 8px;
    right: 8px;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--danger);
    box-shadow: 0 0 0 2px var(--surface-1);
  }
</style>
