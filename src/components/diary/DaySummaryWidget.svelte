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

  <div class="dsw-macros">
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
  </div>
</section>

<style>
  .day-summary-widget {
    padding: 12px 16px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    border-left: 3px solid var(--accent);
  }

  .dsw-ring {
    text-align: center;
  }

  .dsw-macros {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: 6px;
  }
  .dsw-macro-pill {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding: 10px 6px;
    border-radius: var(--radius-md);
    background: var(--pill-bg, var(--surface-2));
  }
  .dsw-macro-val {
    font-size: 16px;
    font-weight: 700;
    color: var(--pill-fg, var(--text-1));
    letter-spacing: -0.01em;
    font-variant-numeric: tabular-nums;
  }
  .dsw-macro-lbl {
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-3);
  }
</style>
