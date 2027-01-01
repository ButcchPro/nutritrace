<script>
  /**
   * FoodDetailSheet — read-only slide-up bottom sheet for a saved food.
   *
   * Phase 2 of the NutritionFactsBox rollout. Replaces the previous "tap a
   * food → navigate to /foods/edit/<id>" flow on the Foods tab with a
   * lighter, in-place card view. The user sees the FDA-style Nutrition
   * Facts card immediately, can log to today's diary without leaving the
   * Foods tab, and reaches the full editor only when they explicitly tap
   * Edit.
   *
   * Visual layout is a 1:1 port of CookTrace's PantryItemSheet minus the
   * pantry-specific bits (no in-stock toggle, no on-hand quantity, no
   * category, no used-in-recipes list). Two-column grid on desktop
   * (≥768px): left column is photo + identity card, right column is stats
   * (Serving Size + Meal picker) + Nutrition Facts card + Add to Diary
   * action. Footer has Delete + Edit. Mobile collapses to single column;
   * the stats grid also collapses (<480px) for tight phone screens.
   *
   * Phase 3 will add inline edit mode + a kebab menu surfacing OFF actions
   * (Refresh from OFF, Contribute to OFF, Save as Copy). For now, Edit
   * always opens the full FoodEditor so no editor capability is lost.
   *
   * Props:
   *   open         — bind:open from the parent. Standard Sheet binding.
   *   food         — the food row to display. NT food shape (imgUrl,
   *                  portion, unit, nutrition, etc.). Null while closed.
   *   defaultMeal  — meal index (0..3) the picker opens to. Parent passes
   *                  the user's last-used meal so the common case is one
   *                  tap on Add to Diary.
   *
   * Events:
   *   edit         — user tapped Edit. Parent opens FoodEditor.
   *   addToDiary   — user tapped + Add to Diary. detail: {food, meal}.
   *   deleted      — user tapped Delete and confirmed. Parent refreshes
   *                  the foods list.
   *   close        — user dismissed the sheet without action.
   */
  import { createEventDispatcher, tick } from 'svelte';
  import { fade } from 'svelte/transition';
  import { _ } from 'svelte-i18n';
  import Sheet from './Sheet.svelte';
  import ActionSheet from './ActionSheet.svelte';
  import NutritionFactsBox from './NutritionFactsBox.svelte';
  import { resolveAssetUrl } from '../../lib/platform.js';
  import { Nutrition, energyUnitSuffix } from '../../lib/nutrition.js';
  import { energyUnit, mealNames, disableAnimations } from '../../stores/settings.js';
  import { NtApi } from '../../lib/api.js';
  import { confirmDialog } from '../../stores/confirmDialog.js';
  import { showSuccess, showError } from '../../stores/toast.js';

  export let open = false;
  export let food = null;
  // #241: 'ok' unless this is an Open Food Facts product with no "as sold"
  // values ('prepared' | 'implausible' | 'none', see off-nutrition.js). The
  // label would read 0 kcal and Add to Diary would log it, so both give way
  // to a notice, and Edit is where the user fills the values in.
  export let offStatus = 'ok';
  // Embedded mode: render the detail content inline (no Sheet
  // wrapper), used by the Foods desktop right pane. Skips the
  // slide-up modal chrome and lets the parent decide layout.
  export let embedded = false;
  // Callback fired by the embedded × button to clear the pane.
  // Only rendered in embedded mode; ignored otherwise.
  export let onDismiss = null;
  // External scan/search results are not in Foods yet. The parent supplies
  // this async saver so the sheet can save the product without adding it to
  // the diary first. Returns the saved library row (or null on failure).
  export let onSaveToFoods = null;

  const dispatch = createEventDispatcher();

  // Local copy that survives the parent setting food=null on close.
  // Without this, the sheet's content flickers blank during the slide-down
  // animation. Refresh whenever the parent opens with a new food.
  let _displayFood = null;
  $: if ((open || embedded) && food) { _displayFood = food; }
  $: if (embedded && !food) { _displayFood = null; }

  // Meal picker ActionSheet — opened when Add to Diary is tapped. The user
  // explicitly picks the destination meal as part of the log action, which
  // is clearer than the previous twin-stat pattern where a "Meal" card sat
  // next to "Serving Size" looking like passive data. Plain meal names —
  // no last-used suggestion suffix, per user preference; every tap is a
  // one-action commit so a suggestion adds noise without speeding the
  // common case.
  let _mealPickerOpen = false;
  $: _mealActions = (($mealNames || [
    $_('ui_foods.meals.defaults.breakfast'),
    $_('ui_foods.meals.defaults.lunch'),
    $_('ui_foods.meals.defaults.dinner'),
    $_('ui_foods.meals.defaults.snacks'),
  ])
    .map((label, value) => ({ label, value })));

  // Image URL: NT foods carry `imgUrl` (camelCase). OFF / USDA picker rows
  // that haven't been saved yet may carry `img_url` (snake_case) or one of
  // the OFF-specific fields. Try in order so the same sheet renders any of
  // these source shapes without a separate path.
  $: _ofImg = _displayFood?.imgUrl
           || _displayFood?.img_url
           || _displayFood?.image_url
           || _displayFood?.image_front_url
           || null;

  // Meals and Recipes are composition snapshots: they carry items[] and are
  // stored per serving (recipe) or as a whole set (meal), never per 100 g.
  // Treating them as mass foods would wrongly show "per 100 g".
  $: _recipeItems = Array.isArray(_displayFood?.items) ? _displayFood.items : [];
  $: _isComposite = !!_displayFood
    && (_recipeItems.length > 0 || _displayFood.is_recipe === true || _displayFood.is_recipe === 1);
  $: _canSaveToFoods = !!onSaveToFoods && !!_displayFood && !_isComposite
    && (_displayFood.id == null || typeof _displayFood.id !== 'number');

  // Serving Size shown in the right-column stat card AND threaded into the
  // NutritionFactsBox so the FDA label reads consistently with the stat.
  $: servingDescription = _displayFood
    ? (_isComposite
      ? (_displayFood.is_recipe ? $_('foods.detail.one_serving') : $_('foods.detail.one_meal'))
      : _formatServing(_displayFood))
    : $_('foods.detail.per_serving');

  // Legacy rows may have nutrition_basis unset even though g/ml foods are
  // stored per 100 g/ml. Derive the basis from the unit so the label stays
  // consistent for every weight/volume card.
  $: _basis = _displayFood && !_isComposite
    ? ((_displayFood.nutrition_basis === 'g' || _displayFood.nutrition_basis === 'ml')
      ? _displayFood.nutrition_basis
      : ((_displayFood.unit === 'g' || _displayFood.unit === 'ml') ? _displayFood.unit : null))
    : null;

  function _formatServing(f) {
    const p = Number(f.portion);
    const u = f.unit || 'g';
    if (!Number.isFinite(p) || p <= 0) return $_('foods.detail.per_serving');
    return `${p} ${u}`;
  }

  // Calories headline for the pill below the food name. Stored kcal
  // converts to the user's preferred energy unit (kcal or kJ) for display.
  $: energyChip = (() => {
    // #241: no "as sold" values means no real calorie figure, not 0.
    if (offStatus !== 'ok') return null;
    const v = _displayFood?.nutrition?.calories;
    if (v == null || v === '') return null;
    const d = Nutrition.displayEnergy(v, $energyUnit);
    return `${d.value} ${energyUnitSuffix($energyUnit)}`;
  })();

  // Sheet → editor transition. The parent's onDetailEdit handler pushes
  // the editor route synchronously; the sheet's own slide-down animation
  // (200ms, built into Sheet.svelte) runs in parallel. Sequencing the
  // close before the navigation (with tick) keeps both motions overlapped
  // so it reads as one cohesive "opening the editor" beat rather than
  // dismiss-then-navigate.
  let _transitioning = false;
  let _saving = false;
  async function onEditTap() {
    if (_transitioning) return;
    _transitioning = true;
    open = false;
    await tick();
    dispatch('edit', { food: _displayFood });
    setTimeout(() => { _transitioning = false; }, 250);
  }

  function onAddToDiaryTap() {
    if (offStatus !== 'ok') return;
    if (_transitioning) return;
    // Open the meal picker; don't close the detail sheet underneath so
    // the user can still see what they're logging while choosing the meal.
    // Final commit (close detail sheet + dispatch addToDiary) happens in
    // onMealPicked once they tap a meal.
    _mealPickerOpen = true;
  }

  async function onSaveToFoodsTap() {
    if (!_canSaveToFoods || _saving || _transitioning) return;
    _saving = true;
    try {
      const saved = await onSaveToFoods(_displayFood);
      if (saved) _displayFood = saved;
    } finally {
      _saving = false;
    }
  }

  function onMealPicked(e) {
    const meal = Number(e.detail?.value) || 0;
    if (_transitioning) return;
    _transitioning = true;
    open = false;
    dispatch('addToDiary', { food: _displayFood, meal });
    setTimeout(() => { _transitioning = false; }, 250);
  }

  async function onDeleteTap() {
    if (_transitioning) return;
    if (!_displayFood?.id) return;
    const composite = _isComposite;
    const recipe = !!_displayFood.is_recipe;
    const ok = await confirmDialog({
      title: composite
        ? $_(recipe ? 'foods.detail.delete_recipe_confirm_title' : 'foods.detail.delete_meal_confirm_title')
        : $_('foods.detail.delete_confirm_title'),
      message: $_(composite ? 'foods.detail.delete_composite_confirm_body' : 'foods.detail.delete_confirm_body',
        { values: { name: _displayFood.name } }),
      confirmLabel: $_('common.delete'),
      cancelLabel: $_('common.cancel'),
      dangerous: true,
    });
    if (!ok) return;
    _transitioning = true;
    try {
      if (composite) await NtApi.deleteMeal(_displayFood.id);
      else await NtApi.deleteFood(_displayFood.id);
      open = false;
      dispatch('deleted', { food: _displayFood });
      showSuccess($_(composite
        ? (recipe ? 'foods.detail.deleted_recipe' : 'foods.detail.deleted_meal')
        : 'foods.detail.deleted'));
    } catch (e) {
      showError((e?.message) || $_('common.errors.delete_failed'));
    } finally {
      setTimeout(() => { _transitioning = false; }, 250);
    }
  }

  function onClose() {
    dispatch('close');
  }
</script>

{#if embedded}
  <div class="detail-embedded" aria-live="polite" aria-atomic="true">
    {#if _displayFood}
      {#key _displayFood?.id || _displayFood?.name}
      <div class="detail-embedded-inner"
        in:fade={{ duration: $disableAnimations ? 0 : 100 }}>
      <!-- Inline header replaces the Sheet title when embedded.
           × dismiss button (only when onDismiss is wired) lets the
           user clear the pane back to the empty state. -->
      <header class="detail-embedded-header">
        <h3 class="detail-embedded-title">{_displayFood.name}</h3>
        {#if onDismiss}
          <button type="button" class="detail-embedded-close"
            on:click={onDismiss}
            aria-label={$_('ui_foods.detail.clear_preview_aria')}
            title={$_('ui_foods.detail.clear_preview')}>
            <span class="material-symbols-rounded">close</span>
          </button>
        {/if}
      </header>
      <div class="grid">
      <!-- LEFT — identity column (photo + brand + barcode pill). Matches
           CookTrace's PantryItemSheet identity card 1:1, minus the
           in-stock toggle and category pill since NT doesn't track those. -->
      <div class="col-identity">
        {#if _ofImg}
          <img class="hero-photo" src={resolveAssetUrl(_ofImg)} alt="" />
        {:else}
          <div class="hero-stub">
            <span class="material-symbols-rounded">restaurant</span>
          </div>
        {/if}
        <div class="identity-info">
          {#if _displayFood.brand}
            <div class="brand">{_displayFood.brand}</div>
          {/if}
          <div class="meta-pills">
            {#if energyChip}
              <span class="pill">{energyChip}</span>
            {/if}
            {#if _displayFood.barcode}
              <span class="pill subtle" title={$_('foods.detail.barcode')}>
                <span class="material-symbols-rounded">barcode_scanner</span>
                {_displayFood.barcode}
              </span>
            {/if}
          </div>
        </div>
        {#if _isComposite}
          <div class="composition">
            <div class="composition-title">
              {$_('foods.detail.ingredients_title')}
              {#if _displayFood.is_recipe && _displayFood.servings}
                · {$_('foods.detail.servings_count', { values: { count: _displayFood.servings } })}
              {/if}
            </div>
            {#if _displayFood.is_recipe && _displayFood.portion}
              <div class="composition-hint">{$_('foods.detail.serving_weight', { values: { portion: _displayFood.portion, unit: _displayFood.unit || 'g' } })}</div>
            {/if}
            {#each _recipeItems as it}
              {@const _itCal = Nutrition.calculate(it).calories || 0}
              {@const _itE = Nutrition.displayEnergy(_itCal, $energyUnit)}
              <div class="composition-item">
                <span class="composition-item-name">{it.name}</span>
                <span class="composition-item-meta">{it.portion} {it.unit}{#if Number(it.quantity) > 1} × {it.quantity}{/if} · {_itE.value.toLocaleString()} {_itE.unit}</span>
              </div>
            {/each}
          </div>
        {/if}
      </div>

      <!-- RIGHT — data column: FDA-style Nutrition Facts label + Add to
           Diary primary button. The label's first line already shows
           Serving Size, so no separate stat card above it. -->
      <div class="col-data">
        {#if offStatus === 'ok'}
          <div class="nutrition-wrap">
            <NutritionFactsBox
              nutrition={_displayFood.nutrition || {}}
              servingDescription={servingDescription}
              nutritionBasis={_basis || ''}
              forceShowAll={_isComposite} />
          </div>
        {:else}
          <div class="off-missing" role="status">
            <span class="material-symbols-rounded" aria-hidden="true">info</span>
            <p>{$_(offStatus === 'none' ? 'foods.detail.off_none' : offStatus === 'implausible' ? 'foods.detail.off_implausible' : 'foods.detail.off_prepared_only')}</p>
          </div>
        {/if}
        <button class="btn btn-primary add-btn"
                disabled={offStatus !== 'ok'}
                on:click={onAddToDiaryTap}
                aria-label={$_('foods.detail.add_to_diary_aria')}>
          <span class="material-symbols-rounded">add</span>
          {$_('foods.detail.add_to_diary')}
        </button>
      </div>
    </div>

    <div class="actions">
      {#if _canSaveToFoods}
        <button class="btn btn-secondary save-foods-btn"
                on:click={onSaveToFoodsTap}
                aria-label={$_('ui_foods.actions.save_to_my_foods')}
                disabled={_saving || _transitioning}>
          <span class="material-symbols-rounded" class:spin={_saving}>{_saving ? 'progress_activity' : 'bookmark_add'}</span>
          {$_('ui_foods.actions.save_to_my_foods')}
        </button>
      {:else}
        <button class="btn btn-secondary danger-btn"
                on:click={onDeleteTap}
                aria-label={_isComposite ? $_('common.delete') : $_('foods.detail.delete_aria')}
                disabled={!_displayFood?.id || _transitioning}>
          <span class="material-symbols-rounded">delete</span>
          {$_('common.delete')}
        </button>
      {/if}
      <button class="btn btn-secondary"
              on:click={onEditTap}
              aria-label={_isComposite ? $_('foods.detail.edit') : $_('foods.detail.edit_aria')}>
        <span class="material-symbols-rounded">edit</span>
        {$_('foods.detail.edit')}
      </button>
    </div>
      </div><!-- /.detail-embedded-inner -->
      {/key}
    {:else}
      <!-- Embedded empty state — parent pane keeps its background,
           we just prompt the user to select something. -->
      <div class="detail-embedded-empty">
        <span class="material-symbols-rounded">restaurant_menu</span>
        <p>{$_('ui_foods.detail.empty')}</p>
      </div>
    {/if}
  </div>
{:else}
<Sheet bind:open title={_displayFood?.name || ''} height="auto" on:close={onClose}>
  {#if _displayFood}
    <div class="grid">
      <!-- LEFT — identity column (same as embedded above). -->
      <div class="col-identity">
        {#if _ofImg}
          <img class="hero-photo" src={resolveAssetUrl(_ofImg)} alt="" />
        {:else}
          <div class="hero-stub">
            <span class="material-symbols-rounded">restaurant</span>
          </div>
        {/if}
        <div class="identity-info">
          {#if _displayFood.brand}
            <div class="brand">{_displayFood.brand}</div>
          {/if}
          <div class="meta-pills">
            {#if energyChip}
              <span class="pill">{energyChip}</span>
            {/if}
            {#if _displayFood.barcode}
              <span class="pill subtle" title={$_('foods.detail.barcode')}>
                <span class="material-symbols-rounded">barcode_scanner</span>
                {_displayFood.barcode}
              </span>
            {/if}
          </div>
        </div>
        {#if _isComposite}
          <div class="composition">
            <div class="composition-title">
              {$_('foods.detail.ingredients_title')}
              {#if _displayFood.is_recipe && _displayFood.servings}
                · {$_('foods.detail.servings_count', { values: { count: _displayFood.servings } })}
              {/if}
            </div>
            {#if _displayFood.is_recipe && _displayFood.portion}
              <div class="composition-hint">{$_('foods.detail.serving_weight', { values: { portion: _displayFood.portion, unit: _displayFood.unit || 'g' } })}</div>
            {/if}
            {#each _recipeItems as it}
              {@const _itCal = Nutrition.calculate(it).calories || 0}
              {@const _itE = Nutrition.displayEnergy(_itCal, $energyUnit)}
              <div class="composition-item">
                <span class="composition-item-name">{it.name}</span>
                <span class="composition-item-meta">{it.portion} {it.unit}{#if Number(it.quantity) > 1} × {it.quantity}{/if} · {_itE.value.toLocaleString()} {_itE.unit}</span>
              </div>
            {/each}
          </div>
        {/if}
      </div>
      <div class="col-data">
        {#if offStatus === 'ok'}
          <div class="nutrition-wrap">
            <NutritionFactsBox
              nutrition={_displayFood.nutrition || {}}
              servingDescription={servingDescription}
              nutritionBasis={_basis || ''}
              forceShowAll={_isComposite} />
          </div>
        {:else}
          <div class="off-missing" role="status">
            <span class="material-symbols-rounded" aria-hidden="true">info</span>
            <p>{$_(offStatus === 'none' ? 'foods.detail.off_none' : offStatus === 'implausible' ? 'foods.detail.off_implausible' : 'foods.detail.off_prepared_only')}</p>
          </div>
        {/if}
        <button class="btn btn-primary add-btn"
                disabled={offStatus !== 'ok'}
                on:click={onAddToDiaryTap}
                aria-label={$_('foods.detail.add_to_diary_aria')}>
          <span class="material-symbols-rounded">add</span>
          {$_('foods.detail.add_to_diary')}
        </button>
      </div>
    </div>
    <div class="actions">
      {#if _canSaveToFoods}
        <button class="btn btn-secondary save-foods-btn"
                on:click={onSaveToFoodsTap}
                aria-label={$_('ui_foods.actions.save_to_my_foods')}
                disabled={_saving || _transitioning}>
          <span class="material-symbols-rounded" class:spin={_saving}>{_saving ? 'progress_activity' : 'bookmark_add'}</span>
          {$_('ui_foods.actions.save_to_my_foods')}
        </button>
      {:else}
        <button class="btn btn-secondary danger-btn"
                on:click={onDeleteTap}
                aria-label={_isComposite ? $_('common.delete') : $_('foods.detail.delete_aria')}
                disabled={!_displayFood?.id || _transitioning}>
          <span class="material-symbols-rounded">delete</span>
          {$_('common.delete')}
        </button>
      {/if}
      <button class="btn btn-secondary"
              on:click={onEditTap}
              aria-label={_isComposite ? $_('foods.detail.edit') : $_('foods.detail.edit_aria')}>
        <span class="material-symbols-rounded">edit</span>
        {$_('foods.detail.edit')}
      </button>
    </div>
  {/if}
</Sheet>
{/if}

<!-- Meal picker: shown after Add to Diary tap. ActionSheet layers above
     the detail sheet so the user can still see the food while choosing
     the destination meal. Tapping a meal commits + closes both sheets;
     Cancel just closes this picker, detail sheet stays open. -->
<ActionSheet
  bind:open={_mealPickerOpen}
  title={$_('foods.detail.add_to_which_meal')}
  actions={_mealActions}
  on:select={onMealPicked} />

<style>
  /* Two-column grid on desktop, single column on mobile. Mirrors CT's
     PantryItemSheet 1:1 — the only deviation is column ratio (CT uses
     1fr / 1.05fr; we match exactly so the FDA card sits where users see
     it in CookTrace too). */
  .grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 14px;
  }

  /* LEFT — identity card (photo + brand + barcode). Bordered surface so
     the photo sits on a clear background that handles non-square product
     shots gracefully (object-fit:contain + letterbox color). */
  .col-identity {
    background: var(--surface-1);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .hero-photo {
    width: 100%;
    aspect-ratio: 1 / 1;
    object-fit: contain;
    background: var(--surface-2);
    display: block;
  }
  .hero-stub {
    width: 100%;
    aspect-ratio: 1 / 1;
    background: var(--surface-2);
    display: flex; align-items: center; justify-content: center;
  }
  .hero-stub .material-symbols-rounded { font-size: 64px; color: var(--text-3); }

  .identity-info {
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .composition {
    border-top: 1px solid var(--border);
    padding: 12px 16px 14px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .composition-title {
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--text-3);
  }
  .composition-hint { font-size: 12px; color: var(--text-3); }
  .composition-item {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 7px 0;
    border-bottom: 1px solid var(--border);
    font-size: 13px;
  }
  .composition-item:last-child { border-bottom: none; padding-bottom: 0; }
  .composition-item-name { color: var(--text-1); min-width: 0; overflow-wrap: anywhere; }
  .composition-item-meta { color: var(--text-3); text-align: right; flex-shrink: 0; }
  .brand { color: var(--text-3); font-size: 13px; font-weight: 500; }
  .meta-pills { display: flex; gap: 6px; flex-wrap: wrap; }
  .pill {
    display: inline-flex; align-items: center; gap: 4px;
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--accent);
    border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent);
    border-radius: var(--radius-full, 99px);
    padding: 3px 9px;
    font-size: 11px;
    font-weight: 600;
  }
  .pill.subtle { background: var(--surface-2); color: var(--text-3); border-color: var(--border); }
  .pill .material-symbols-rounded { font-size: 14px; }

  /* RIGHT — data column. */
  .col-data {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .nutrition-wrap { display: flex; justify-content: center; }

  .add-btn {
    width: 100%;
    height: 44px;
    display: inline-flex; align-items: center; justify-content: center; gap: 6px;
    font-size: 14px;
  }
  .add-btn .material-symbols-rounded { font-size: 18px; }

  /* Footer — Delete + Edit. Delete is danger-styled (matches CT). Edit
     stays secondary because the primary action on this sheet is
     contextually Add to Diary (which lives in col-data above). */
  .actions {
    display: flex;
    gap: 8px;
    justify-content: space-between;
    padding-top: 12px;
    margin-top: 6px;
    border-top: 1px solid var(--border);
  }
  .actions .btn {
    flex: 1;
    height: 44px;
    font-size: 14px;
    display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  }
  .actions .btn .material-symbols-rounded { font-size: 18px; }
  .danger-btn {
    color: var(--danger);
    border-color: color-mix(in srgb, var(--danger) 35%, var(--border));
  }
  .danger-btn:hover:not(:disabled) {
    background: color-mix(in srgb, var(--danger) 12%, transparent);
  }
  .save-foods-btn .material-symbols-rounded.spin {
    animation: save-foods-spin 1s linear infinite;
  }
  @keyframes save-foods-spin { to { transform: rotate(360deg); } }

  /* Desktop (≥768px) — two-column split. Matches CT's breakpoint and
     column ratio so the layout is identical at desktop widths. */
  @media (min-width: 768px) {
    .grid {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr);
      gap: 16px;
      align-items: start;
    }
  }

  /* Embedded mode — no sheet chrome, just the content inline for
     the Foods desktop right-pane. Own header replaces the Sheet
     title; empty state prompts when no food is selected. */
  .detail-embedded {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  /* Force single-column stack in the pane no matter the viewport
     width. The sheet's .grid rule flips to two columns at ≥768px
     viewport, but the pane is only ~380-420px wide — media queries
     look at viewport, not container, so without this override the
     content gets squeezed into two ~180px columns and spills off
     the right edge. */
  .detail-embedded :global(.grid) {
    grid-template-columns: minmax(0, 1fr);
  }
  /* Pane hero photo — cap so it doesn't dominate the pane on tall
     images. */
  .detail-embedded :global(.hero-photo),
  .detail-embedded :global(.hero-stub) {
    max-height: 220px;
    aspect-ratio: auto;
  }
  .detail-embedded-header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    padding: 0 4px 4px;
    border-bottom: 1px solid var(--border);
  }
  .detail-embedded-title {
    margin: 0;
    font-size: 16px;
    font-weight: 700;
    color: var(--text-1);
    letter-spacing: -0.01em;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .detail-embedded-close {
    background: transparent;
    border: none;
    color: var(--text-3);
    width: 26px;
    height: 26px;
    border-radius: var(--radius-full);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    transition: background 120ms ease, color 120ms ease;
  }
  .detail-embedded-close:hover { background: var(--surface-2); color: var(--text-1); }
  .detail-embedded-close :global(.material-symbols-rounded) { font-size: 18px; }
  .detail-embedded-empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 40px 20px;
    color: var(--text-3);
    text-align: center;
  }
  .detail-embedded-empty :global(.material-symbols-rounded) {
    font-size: 40px;
    opacity: 0.6;
  }
  .detail-embedded-empty p {
    margin: 0;
    font-size: 13px;
  }
  /* #241: an OFF product with no "as sold" values. */
  .off-missing {
    display: flex; gap: 8px; align-items: flex-start;
    padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-md);
    background: var(--surface-2); color: var(--text-2); font-size: 13px;
  }
  .off-missing > .material-symbols-rounded { font-size: 18px; color: var(--accent); flex-shrink: 0; }
  .off-missing p { margin: 0; line-height: 1.4; }
</style>
