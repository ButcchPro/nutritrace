<script>
  /**
   * Diary → daily nutrition card.
   *
   * The old Nutrition Summary sheet is gone. Its useful part — the
   * calorie ring and the three macro cards — now lives directly in the
   * diary: in the desktop right rail and in the main mobile column.
   * The macro cards always show grams; there is no percent mode or
   * summary-sheet link here.
   */
  import { _ } from 'svelte-i18n';
  import MacroRing from './MacroRing.svelte';
  import TraceBentoButton from '../ai/TraceBentoButton.svelte';
  import { aiEffectivelyEnabled } from '../../stores/settings.js';

  // Tweened animated totals from Diary.svelte
  export let eatenKcal    = 0;
  export let protein      = 0;
  export let carbs        = 0;
  export let fat          = 0;

  export let goalKcal     = 2000;
</script>

<section class="day-summary-widget card">
  <div class="dsw-ring">
    <MacroRing
      calories={eatenKcal}
      caloriesGoal={goalKcal}
      {protein}
      {carbs}
      {fat}
      hideLegend={true}
    />
  </div>

  <div class="dsw-macros" class:no-trace={!$aiEffectivelyEnabled}>
    <div class="dsw-macro-pill" style="--pill-bg:var(--macro-protein-dim);--pill-fg:var(--macro-protein)">
      <span class="dsw-macro-val">{Math.round(protein)} {$_('unit_symbols.g')}</span>
      <span class="dsw-macro-lbl">{$_('nutriments.proteins')}</span>
    </div>
    <div class="dsw-macro-pill" style="--pill-bg:var(--macro-carbs-dim);--pill-fg:var(--macro-carbs)">
      <span class="dsw-macro-val">{Math.round(carbs)} {$_('unit_symbols.g')}</span>
      <span class="dsw-macro-lbl">{$_('nutriments.carbohydrates')}</span>
    </div>
    <div class="dsw-macro-pill" style="--pill-bg:var(--macro-fat-dim);--pill-fg:var(--macro-fat)">
      <span class="dsw-macro-val">{Math.round(fat)} {$_('unit_symbols.g')}</span>
      <span class="dsw-macro-lbl">{$_('nutriments.fat')}</span>
    </div>
    {#if $aiEffectivelyEnabled}
      <div class="dsw-trace-cell">
        <TraceBentoButton />
      </div>
    {/if}
  </div>
</section>

<style>
  .day-summary-widget {
    padding: 18px 16px 16px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .dsw-ring {
    text-align: center;
    padding: 2px 0;
  }

  .dsw-macros {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }
  .dsw-macros.no-trace {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .dsw-macro-pill {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding: 8px 4px;
    aspect-ratio: 1;
    border-radius: var(--radius-md);
    background: var(--pill-bg, var(--surface-2));
  }
  .dsw-trace-cell {
    min-width: 0;
    aspect-ratio: 1;
  }
  .dsw-macro-val {
    font-size: 15px;
    font-weight: 700;
    color: var(--pill-fg, var(--text-1));
    letter-spacing: -0.01em;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .dsw-macro-lbl {
    font-size: 9px;
    font-weight: 600;
    letter-spacing: 0;
    text-transform: uppercase;
    color: var(--pill-fg, var(--text-2));
    text-align: center;
    line-height: 1.15;
    white-space: nowrap;
  }
  @media (max-width: 360px) {
    .dsw-macro-val { font-size: 13px; }
    .dsw-macro-lbl { font-size: 8px; }
  }
</style>
