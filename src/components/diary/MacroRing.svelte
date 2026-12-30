<script>
  import { tweened } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';
  import { slide } from 'svelte/transition';
  import { _ } from 'svelte-i18n';
  import { energyUnit, macroLegendMode } from '../../stores/settings.js';
  import { Nutrition } from '../../lib/nutrition.js';

  export let calories    = 0;
  export let caloriesGoal = 2000;
  export let fat     = 0;
  export let carbs   = 0;
  export let protein = 0;
  // Per-macro absolute goals in grams. When null and macroLegendMode is
  // 'grams', the legend shows plain grams without the "/goal" suffix.
  export let proteinGoal = null;
  export let carbGoal    = null;
  export let fatGoal     = null;
  // Diary's daily card always shows grams; the old summary sheet's
  // percent/grams legend must not reappear there even if the saved
  // macroLegendMode preference is still 'percent'.
  export let hideLegend  = false;

  // Display values switch to user's chosen energy unit (kcal | kJ).
  // Internal arithmetic stays in kcal for the macro arc math.
  $: _displayCals = Nutrition.displayEnergy($aCals, $energyUnit);
  $: _displayGoal = Nutrition.displayEnergy(caloriesGoal, $energyUnit);

  const SIZE = 200;
  const STROKE = 14;
  const R = (SIZE - STROKE) / 2;
  const C = 2 * Math.PI * R;

  // Animate values
  const aFat     = tweened(0, { duration: 600, easing: cubicOut });
  const aCarbs   = tweened(0, { duration: 600, easing: cubicOut });
  const aProtein = tweened(0, { duration: 600, easing: cubicOut });
  const aCals    = tweened(0, { duration: 700, easing: cubicOut });

  $: aFat.set(fat);
  $: aCarbs.set(carbs);
  $: aProtein.set(protein);
  $: aCals.set(calories);

  $: total = ($aFat * 9) + ($aCarbs * 4) + ($aProtein * 4);

  function arc(value, total) {
    if (!total) return C; // empty ring
    const pct = Math.min(value / total, 1);
    return C - C * pct;
  }

  $: fatKcal     = $aFat * 9;
  $: carbsKcal   = $aCarbs * 4;
  $: proteinKcal = $aProtein * 4;

  $: fatOffset     = C;
  $: carbsOffset   = arc(fatKcal, total);
  $: proteinOffset = arc(fatKcal + carbsKcal, total);

  // Same largest-remainder helper as the meal bars and the bottom summary,
  // so every displayed macro split is consistent and sums to 100.
  $: macroPcts = Nutrition.macroPercents({
    fat: $aFat,
    carbohydrates: $aCarbs,
    proteins: $aProtein
  });

  // Rotation so segments appear in order: fat -> carbs -> protein
  $: fatRotate     = -90;
  $: carbsRotate   = fatRotate + (fatKcal / (total || 1)) * 360;
  $: proteinRotate = carbsRotate + (carbsKcal / (total || 1)) * 360;

  $: caloriesPct = caloriesGoal ? Math.min($aCals / caloriesGoal, 1) : 0;
  $: bgOffset    = C - C * caloriesPct;
</script>

<div class="ring-wrap">
  <svg width={SIZE} height={SIZE} viewBox="0 0 {SIZE} {SIZE}" class="ring-svg">
    <!-- The ring interior stays clean white in the Northern Pastel scheme. -->
    <circle
      cx={SIZE/2} cy={SIZE/2} r={R - STROKE - 14}
      fill="var(--ring-bg)"
    />
    <!-- Background track -->
    <circle
      cx={SIZE/2} cy={SIZE/2} r={R}
      fill="none"
      stroke="var(--ring-track)"
      stroke-width={STROKE}
    />
    <!-- Outer calorie progress ring -->
    <circle
      cx={SIZE/2} cy={SIZE/2} r={R}
      fill="none"
      stroke="var(--macro-calories)"
      stroke-width={STROKE}
      stroke-dasharray={C}
      stroke-dashoffset={bgOffset}
      stroke-linecap="round"
      transform="rotate(-90 {SIZE/2} {SIZE/2})"
      opacity="0.55"
    />
    <!-- Fat segment -->
    <circle
      cx={SIZE/2} cy={SIZE/2} r={R - STROKE - 4}
      fill="none"
      stroke="var(--fats-color)"
      stroke-width={STROKE - 2}
      stroke-dasharray={C * 0.9}
      stroke-dashoffset={arc(fatKcal, total)}
      stroke-linecap="round"
      transform="rotate({fatRotate} {SIZE/2} {SIZE/2})"
    />
    <!-- Carbs segment -->
    <circle
      cx={SIZE/2} cy={SIZE/2} r={R - STROKE - 4}
      fill="none"
      stroke="var(--carbs-color)"
      stroke-width={STROKE - 2}
      stroke-dasharray={C * 0.9}
      stroke-dashoffset={arc(carbsKcal, total)}
      stroke-linecap="round"
      transform="rotate({carbsRotate} {SIZE/2} {SIZE/2})"
    />
    <!-- Protein segment -->
    <circle
      cx={SIZE/2} cy={SIZE/2} r={R - STROKE - 4}
      fill="none"
      stroke="var(--protein-color)"
      stroke-width={STROKE - 2}
      stroke-dasharray={C * 0.9}
      stroke-dashoffset={arc(proteinKcal, total)}
      stroke-linecap="round"
      transform="rotate({proteinRotate} {SIZE/2} {SIZE/2})"
    />
  </svg>

  <!-- Centre text -->
  <div class="ring-center">
    <span class="ring-cals">{_displayCals.value.toLocaleString()}</span>
    <span class="ring-unit">{$energyUnit === 'kJ' ? $_('unit_symbols.kj') : $_('unit_symbols.kcal')}</span>
    {#if caloriesGoal}
      <span class="ring-goal">{$_('ui_diary.ring.of_goal', { values: { goal: _displayGoal.value.toLocaleString() } })}</span>
    {/if}
  </div>

</div>

<!-- Macro legend — only rendered in percent mode, since grams mode
     puts the same info on the color-coded pill cards below (Diary
     .svelte's .ns-macros row) and rendering it here would duplicate.
     The mode toggle itself lives in Diary.svelte's sheet toolbar so
     it stays visible regardless of what's rendered here. #95. -->
{#if !hideLegend && $macroLegendMode !== 'grams'}
  <div class="macro-legend" transition:slide|local={{ duration: 220, easing: cubicOut }}>
    <div class="macro-item">
      <span class="dot protein"></span>
      <span class="macro-val">{macroPcts.protein}%</span>
      <span class="macro-lbl">{$_('diary_deep.protein')}</span>
    </div>
    <div class="macro-item">
      <span class="dot carbs"></span>
      <span class="macro-val">{macroPcts.carbs}%</span>
      <span class="macro-lbl">{$_('diary_deep.carbs')}</span>
    </div>
    <div class="macro-item">
      <span class="dot fat"></span>
      <span class="macro-val">{macroPcts.fat}%</span>
      <span class="macro-lbl">{$_('diary_deep.fat')}</span>
    </div>
  </div>
{/if}

<style>
  .ring-wrap {
    position: relative;
    width: 200px;
    height: 200px;
    margin: 0 auto;
  }
  .ring-svg { display: block; overflow: visible; }
  .ring-center {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
  }
  .ring-cals  { font-size: 36px; font-weight: 700; letter-spacing: -0.03em; line-height: 1; color: var(--ring-text); }
  .ring-unit  { font-size: 12px; font-weight: 500; color: var(--ring-muted); }
  .ring-goal  { font-size: 13px; font-weight: 600; color: var(--ring-muted); }

  .macro-legend {
    display: flex;
    justify-content: center;
    gap: 20px;
    margin-top: 16px;
  }
  .macro-item {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-direction: column;
    text-align: center;
  }
  .dot {
    width: 8px; height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
  }
  .dot.fat     { background: var(--fats-color); }
  .dot.carbs   { background: var(--carbs-color); }
  .dot.protein { background: var(--protein-color); }
  .macro-val   { font-size: 15px; font-weight: 600; }
  .macro-lbl   { font-size: 11px; color: var(--text-3); font-weight: 500; }
</style>
