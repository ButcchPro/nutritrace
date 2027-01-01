<!--
  FastingWidget.svelte — Diary's top-of-page intermittent-fasting tracker.

  States:
    - Idle      — no active fast. Last-fast hint + preset/custom picker + Start.
    - Active    — running fast with elapsed + progress + target end. Tap the
                  start time to edit (forgot to start on time).
    - Reached   — same layout as Active with green styling.

  Custom presets: user can save up to 3 named custom goal hours via the
  Custom mode's "Save as preset" action. Saved presets appear as chips and
  long-press deletes them.

  Mounted only when settings.fastingEnabled is true (parent gates).
-->
<script>
  import { onMount, onDestroy } from 'svelte';
  import { slide } from 'svelte/transition';
  import { _, locale } from 'svelte-i18n';
  import { activeFast, fastHistory, elapsedMs, loadFasting, startFast, endFast, checkScheduleAndStart } from '../../stores/fasting.js';
  import { fastingDefaultHours, fastingNotifyOnGoal, fastingCustomPresets, dateFormat } from '../../stores/settings.js';
  import { NtApi } from '../../lib/api.js';
  import { showSuccess, showError } from '../../stores/toast.js';
  import { confirmDialog } from '../../stores/confirmDialog.js';
  import DateInput from '../ui/DateInput.svelte';
  import { decimalInput, parseDecimal } from '../../lib/decimal-input.js';
  import TimePicker from '../ui/TimePicker.svelte';

  const BUILTIN_PRESETS = [
    { label: '14:10', hours: 14 },
    { label: '16:8',  hours: 16 },
    { label: '18:6',  hours: 18 },
    { label: 'OMAD',  hours: 23 },
  ];

  let _selectedHours = 16;
  let _showCustom = false;
  let _customHours = '';
  let _customName = '';
  let _onVis = null;
  let _isDestroyed = false;

  let _editingStart = false;
  let _editStartDate = ''; // YYYY-MM-DD (DateInput)
  let _editStartTime = ''; // HH:MM (TimePicker, 24h)
  // Today's ISO date used to cap the DateInput so you can't pick a future day.
  $: _todayIso = (() => { const d = new Date(); const pad = n => String(n).padStart(2,'0'); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; })();

  $: _selectedHours = $fastingDefaultHours || 16;

  onMount(async () => {
    await loadFasting();
    // Recurring schedule — fire on Diary mount + on tab return
    await checkScheduleAndStart();
    if (_isDestroyed) return;
    _onVis = () => { if (document.visibilityState === 'visible') checkScheduleAndStart(); };
    document.addEventListener('visibilitychange', _onVis);
  });

  // Register cleanup synchronously. Calling onDestroy() after the awaits in
  // onMount throws lifecycle_outside_component in Svelte 5.
  onDestroy(() => {
    _isDestroyed = true;
    if (_onVis) document.removeEventListener('visibilitychange', _onVis);
  });

  $: _active = $activeFast;
  $: _goalMs    = _active ? (_active.goal_hours || 16) * 3600 * 1000 : 0;
  $: _progress  = _active ? Math.min(1, $elapsedMs / _goalMs) : 0;
  $: _reached   = _active && $elapsedMs >= _goalMs;
  $: _targetEnd = _active ? new Date(new Date(_active.start_at).getTime() + _goalMs) : null;
  $: _startedAt = _active ? new Date(_active.start_at) : null;

  // Last completed fast — drives the "Last fast: 14h 23m, 2h ago" hint on idle.
  $: _lastFast = (() => {
    const completed = ($fastHistory || []).filter(f => f.end_at);
    if (!completed.length) return null;
    completed.sort((a, b) => new Date(b.end_at) - new Date(a.end_at));
    return completed[0];
  })();
  $: _lastFastDuration = _lastFast
    ? ((new Date(_lastFast.end_at) - new Date(_lastFast.start_at)) / 3600000)
    : 0;
  $: _lastFastDurationLabel = _lastFastDuration.toLocaleString($locale || undefined, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  });
  $: _lastFastAgo = _lastFast ? _fmtAgo(Date.now() - new Date(_lastFast.end_at).getTime()) : '';

  // Goal-reached push fires once per fast.
  let _notifiedFor = null;
  $: if (_reached && _active && _notifiedFor !== _active.id && $fastingNotifyOnGoal) {
    _notifiedFor = _active.id;
    _fireReachedNotification();
  }
  async function _fireReachedNotification() {
    try {
      const { notify } = await import('../../lib/notifications.js');
      const hours = ((_active.goal_hours) || 16).toLocaleString($locale || undefined, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1
      });
      await notify('fastingNotifyOnGoal', $_('ui_diary_widgets.fasting.goal_reached_title'), $_('ui_diary_widgets.fasting.goal_reached_body', { values: { hours } }), 5);
    } catch {}
  }

  function _fmtElapsed(ms) {
    if (ms <= 0) return `0 ${$_('unit_symbols.h')} 0 ${$_('unit_symbols.min')}`;
    const totalMin = Math.floor(ms / 60000);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return `${h} ${$_('unit_symbols.h')} ${m} ${$_('unit_symbols.min')}`;
  }

  function _fmtTime(d) {
    if (!d) return '';
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  // Format a date for the active-fast meta line. Disambiguates when the
  // target end (or back-dated start) is on a different calendar day —
  // overnight 16:8 fasts started in the evening end the next day, and just
  // showing "Target 12:59 PM" is ambiguous about which day.
  //   Same day      → "12:59 PM"
  //   Yesterday     → "Yesterday 8:30 PM"
  //   Tomorrow      → "Tomorrow 12:59 PM"
  //   Further out   → "May 14, 12:59 PM"  (date format honors user's setting)
  function _fmtDateTime(d) {
    if (!d) return '';
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const target = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const diffDays = Math.round((target - today) / 86400000);
    const time = _fmtTime(d);
    if (diffDays === 0) return time;
    if (diffDays === 1) return $_('ui_diary_widgets.fasting.tomorrow_at', { values: { time } });
    if (diffDays === -1) return $_('ui_diary_widgets.fasting.yesterday_at', { values: { time } });
    // Beyond ±1 day, render the date in the user's chosen format.
    const fmt = $dateFormat || 'natural';
    const m  = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const y  = d.getFullYear();
    let datePart;
    if (fmt === 'US')   datePart = `${m}/${day}/${y}`;
    else if (fmt === 'EU')  datePart = `${day}/${m}/${y}`;
    else if (fmt === 'ISO') datePart = `${y}-${m}-${day}`;
    else datePart = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    return `${datePart}, ${time}`;
  }

  function _fmtAgo(ms) {
    const min = Math.floor(ms / 60000);
    if (min < 60) return min <= 1 ? $_('ui_diary_widgets.fasting.ago.just_now') : $_('ui_diary_widgets.fasting.ago.minutes', { values: { count: min } });
    const h = Math.floor(min / 60);
    if (h < 24) return $_('ui_diary_widgets.fasting.ago.hours', { values: { count: h } });
    const d = Math.floor(h / 24);
    return d === 1 ? $_('ui_diary_widgets.fasting.ago.yesterday') : $_('ui_diary_widgets.fasting.ago.days', { values: { count: d } });
  }

  async function _onStart() {
    const hrs = _showCustom ? parseDecimal(_customHours) : _selectedHours;
    if (!Number.isFinite(hrs) || hrs <= 0) {
      showError($_('ui_diary_widgets.fasting.error_goal_range'));
      return;
    }
    fastingDefaultHours.set(hrs);
    await startFast(hrs);
    _showCustom = false;
    _customName = '';
  }

  async function _onEnd() {
    const ok = await confirmDialog({
      title: $_('ui_diary_widgets.fasting.end_confirm_title'),
      message: $_('ui_diary_widgets.fasting.end_confirm_message', { values: { duration: _fmtElapsed($elapsedMs) } }),
      confirmText: $_('fasting.end_fast'),
      cancelText: $_('fasting.cancel'),
    });
    if (!ok) return;
    await endFast();
  }

  function _saveCustomPreset() {
    const hrs = parseDecimal(_customHours);
    if (!Number.isFinite(hrs) || hrs <= 0 || hrs > 168) {
      showError($_('ui_diary_widgets.fasting.error_goal_invalid'));
      return;
    }
    const duration = hrs.toLocaleString($locale || undefined, { maximumFractionDigits: 1 });
    const name = (_customName || `${duration} ${$_('unit_symbols.h')}`).trim().slice(0, 20);
    const next = [...($fastingCustomPresets || []), { name, hours: hrs }].slice(-3);
    fastingCustomPresets.set(next);
    _customName = '';
    showSuccess($_('ui_diary_widgets.fasting.preset_saved', { values: { name } }));
  }

  async function _removeCustomPreset(idx) {
    const next = ($fastingCustomPresets || []).filter((_, i) => i !== idx);
    fastingCustomPresets.set(next);
  }
  async function _confirmRemoveCustomPreset(p, idx) {
    if (await confirmDialog({
      title: $_('ui_diary_widgets.fasting.preset_remove_title', { values: { name: p.name } }),
      confirmText: $_('ui_diary_widgets.common.remove'),
      cancelText: $_('common.cancel'),
      dangerous: true,
    })) {
      _removeCustomPreset(idx);
    }
  }

  function _openEditStart() {
    if (!_active) return;
    const d = new Date(_active.start_at);
    const pad = n => String(n).padStart(2, '0');
    _editStartDate = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    _editStartTime = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    _editingStart = true;
  }

  async function _saveEditStart() {
    if (!_active || !_editStartDate || !_editStartTime) return;
    // Compose a local Date from the date + time strings then send as ISO UTC.
    const [yy, mm, dd] = _editStartDate.split('-').map(n => parseInt(n));
    const [hh, mi]     = _editStartTime.split(':').map(n => parseInt(n));
    const newStart = new Date(yy, mm - 1, dd, hh, mi, 0, 0);
    if (isNaN(newStart.getTime())) { showError($_('ui_diary_widgets.fasting.error_invalid_datetime')); return; }
    if (newStart.getTime() > Date.now()) { showError($_('ui_diary_widgets.fasting.error_start_future')); return; }
    if (newStart.getTime() < Date.now() - 7 * 24 * 3600 * 1000) {
      showError($_('ui_diary_widgets.fasting.error_start_too_old')); return;
    }
    try {
      await NtApi.patch(`/api/fasts/${_active.id}`, { start_at: newStart.toISOString() });
      await loadFasting();
      _editingStart = false;
      showSuccess($_('ui_diary_widgets.fasting.start_updated'));
    } catch (e) { showError(e?.message || $_('ui_diary_widgets.fasting.error_update')); }
  }
</script>

<div class="fasting-card" class:active={_active} class:reached={_reached}>
  {#if !_active}
    <!-- Idle state -->
    <div class="fast-idle">
      <div class="fast-idle-head">
        <span class="material-symbols-rounded fast-icon">timer</span>
        <div class="fast-idle-main">
          <div class="fast-idle-title">{$_('ui_diary_widgets.fasting.state_fasting')}</div>
          {#if _lastFast}
            <div class="fast-last-hint">
              {$_('ui_diary_widgets.fasting.last_fast_label')}
              <strong>{_lastFastDurationLabel} {$_('unit_symbols.h')}</strong>
              {$_('ui_diary_widgets.fasting.last_fast_ended', { values: { ago: _lastFastAgo } })}
            </div>
          {/if}
        </div>
      </div>
      <div class="fast-idle-presets">
        {#each BUILTIN_PRESETS as p}
          <button class="fast-preset" class:active={!_showCustom && _selectedHours === p.hours}
            on:click={() => { _showCustom = false; _selectedHours = p.hours; }}>
            {p.label}
          </button>
        {/each}
        {#each ($fastingCustomPresets || []) as p, i}
          <span class="fast-preset-item">
            <button class="fast-preset custom-preset"
              class:active={!_showCustom && _selectedHours === p.hours}
              on:click={() => { _showCustom = false; _selectedHours = p.hours; }}
              on:contextmenu|preventDefault={() => _confirmRemoveCustomPreset(p, i)}>
              {p.name}
            </button>
            <button type="button" class="fast-preset-remove"
              on:click={(e) => { e.stopPropagation(); _confirmRemoveCustomPreset(p, i); }}
              aria-label={$_('common.delete')}
              title={$_('common.delete')}>
              <span class="material-symbols-rounded" style="font-size:16px">close</span>
            </button>
          </span>
        {/each}
        <button class="fast-preset" class:active={_showCustom}
          on:click={() => { _showCustom = true; if (!_customHours) _customHours = String(_selectedHours); }}>
          {$_('ui_diary_widgets.fasting.custom')}
        </button>
      </div>
      {#if _showCustom}
        <div class="fast-custom" transition:slide={{ duration: 140 }}>
          <input class="input" type="text" inputmode="decimal" use:decimalInput bind:value={_customHours}
            placeholder={$_('fasting.hours_ph')} />
          <span class="fast-custom-suffix">{$_('ui_diary_widgets.fasting.hours_suffix')}</span>
          {#if ($fastingCustomPresets || []).length < 3}
            <input class="input fast-custom-name" type="text" maxlength="20"
              placeholder={$_('fasting.name_ph')} bind:value={_customName} />
            <button class="btn-icon fast-custom-save" on:click={_saveCustomPreset}
              title={$_('ui_diary_widgets.fasting.save_as_preset')} aria-label={$_('ui_diary_widgets.fasting.save_as_preset')}>
              <span class="material-symbols-rounded">bookmark_add</span>
            </button>
          {/if}
        </div>
      {/if}
      <button class="btn btn-primary fast-start-btn" on:click={_onStart}>{$_('fasting.start')}</button>
    </div>
  {:else}
    <!-- Active / Reached state -->
    <div class="fast-active">
      <div class="fast-active-row">
        <span class="material-symbols-rounded fast-icon">{_reached ? 'check_circle' : 'timer'}</span>
        <div class="fast-active-main">
          <div class="fast-active-title">
            {_reached ? $_('ui_diary_widgets.fasting.state_goal_reached') : $_('ui_diary_widgets.fasting.state_fasting')} · <strong>{_fmtElapsed($elapsedMs)}</strong>
          </div>
          <div class="fast-active-meta">
            <button class="fast-edit-start" on:click={_openEditStart}
              title={$_('ui_diary_widgets.fasting.edit_start_time')} aria-label={$_('ui_diary_widgets.fasting.edit_start_time')}>
              {$_('ui_diary_widgets.fasting.started_at', { values: { when: _fmtDateTime(_startedAt) } })}
              <span class="material-symbols-rounded">edit</span>
            </button>
            {$_('ui_diary_widgets.fasting.active_meta', { values: { hours: _active.goal_hours, target: _fmtDateTime(_targetEnd) } })}
          </div>
        </div>
        <button class="btn btn-secondary fast-end-btn" on:click={_onEnd}>{$_('fasting.end_fast')}</button>
      </div>
      <div class="fast-progress-track">
        <div class="fast-progress-fill" style="width:{(_progress * 100).toFixed(2)}%"></div>
      </div>
      {#if _editingStart}
        <div class="fast-edit-row" transition:slide={{ duration: 140 }}>
          <div class="fast-edit-fields">
            <DateInput bind:value={_editStartDate} max={_todayIso} />
            <TimePicker bind:value={_editStartTime} />
          </div>
          <div class="fast-edit-actions">
            <button class="btn btn-secondary" on:click={() => _editingStart = false}>{$_('fasting.cancel')}</button>
            <button class="btn btn-primary" on:click={_saveEditStart}>{$_('common.save')}</button>
          </div>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .fasting-card {
    background: var(--surface-1);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-sm);
    padding: 16px;
    margin: 0;
    width: 100%;
  }
  .fasting-card.active   { border-color: color-mix(in srgb, var(--macro-fat) 28%, var(--border)); }
  .fasting-card.reached  { border-color: color-mix(in srgb, var(--success) 28%, var(--border)); }

  .fast-idle { display: flex; flex-direction: column; gap: 10px; }
  .fast-idle-head { display: flex; align-items: center; gap: 12px; }
  .fast-icon { font-size: 24px; color: var(--macro-fat); flex-shrink: 0; }
  .fasting-card.reached  .fast-icon { color: var(--success); }
  .fast-idle-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .fast-idle-title { font-size: 15px; font-weight: 600; color: var(--text-1); }
  .fast-last-hint { font-size: 11px; color: var(--text-2); }
  .fast-last-hint strong { color: var(--text-1); font-feature-settings: 'tnum'; }

  .fast-idle-presets {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    justify-content: center;
    padding: 2px 0;
  }
  .fast-preset {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    line-height: 1.2;
    padding: 4px 10px; font-size: 12px; font-weight: 500;
    background: var(--surface-2); border: 1px solid var(--border);
    border-radius: 99px; color: var(--text-2); cursor: pointer;
    flex-shrink: 0;
  }
  .fast-preset.active {
    background: var(--macro-fat-dim);
    border-color: var(--macro-fat); color: var(--macro-fat); font-weight: 600;
  }
  .custom-preset { font-style: italic; }
  .custom-preset.active { font-style: normal; }
  .fast-preset-item { display: inline-flex; align-items: stretch; }
  .fast-preset-item .custom-preset {
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
    border-right: 0;
  }
  .fast-preset-remove {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    padding: 0;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-left: 0;
    border-radius: 0 99px 99px 0;
    color: var(--text-3);
    cursor: pointer;
  }
  .fast-preset-remove:hover { color: var(--danger); }

  .fast-custom { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .fast-custom .input { width: 90px; height: 32px; font-size: 13px; }
  .fast-custom-name { width: 130px !important; }
  .fast-custom-suffix { font-size: 12px; color: var(--text-2); }
  .fast-custom-save { padding: 4px; color: var(--accent); }
  .fast-start-btn {
    width: 50%; height: 28px; min-height: 0; padding: 0 12px; align-self: center;
    border-radius: 20px;
    background: color-mix(in srgb, var(--fasting-cta) 70%, transparent);
    color: #FFFFFF;
    border: 1px solid color-mix(in srgb, var(--fasting-cta) 70%, transparent);
    font-size: 16px; font-weight: 600; line-height: 1.2; flex-shrink: 0; box-shadow: none;
  }
  .fast-start-btn:hover {
    background: color-mix(in srgb, var(--fasting-cta-hover) 85%, transparent);
    border-color: color-mix(in srgb, var(--fasting-cta-hover) 85%, transparent);
  }
  .fast-start-btn:active { transform: scale(0.98); }

  .fast-active { display: flex; flex-direction: column; gap: 10px; }
  .fast-active-row { display: flex; align-items: center; gap: 12px; }
  .fast-active-main { flex: 1; min-width: 0; }
  .fast-active-title { font-size: 15px; color: var(--text-1); }
  .fast-active-title strong { color: var(--text-1); font-variant-numeric: tabular-nums; }
  .fast-active-meta { font-size: 12px; color: var(--text-2); margin-top: 2px; display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
  .fast-edit-start {
    background: none; border: none; padding: 0; cursor: pointer;
    color: var(--text-2); font-size: 12px;
    display: inline-flex; align-items: center; gap: 2px;
    text-decoration: underline; text-decoration-style: dotted; text-underline-offset: 2px;
  }
  .fast-edit-start:hover { color: var(--accent); }
  .fast-edit-start .material-symbols-rounded { font-size: 12px; }

  .fast-edit-row {
    display: flex; flex-direction: column; gap: 8px;
    padding: 8px 0;
  }
  .fast-edit-fields { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .fast-edit-actions { display: flex; gap: 6px; justify-content: flex-end; }
  .fast-edit-row .btn { height: 36px; font-size: 12px; padding: 0 14px; }

  .fast-end-btn {
    height: 36px;
    padding: 0 14px;
    font-size: 12px;
    flex-shrink: 0;
    background: #1F2937;
    border-color: #1F2937;
    color: #FFFFFF;
  }
  .fast-end-btn:hover { background: #111827; border-color: #111827; }
  .fasting-card.reached .fast-end-btn { background: #065F46; border-color: #065F46; }
  .fasting-card.reached .fast-end-btn:hover { background: #064E3B; border-color: #064E3B; }

  .fast-progress-track {
    height: 6px; background: var(--surface-3); border-radius: var(--radius-full); overflow: hidden;
  }
  .fast-progress-fill {
    height: 100%;
    background: var(--macro-fat);
    transition: width 800ms linear;
  }
  .fasting-card.reached .fast-progress-fill { background: var(--success); }
</style>
