# Trace USDA Search and Meal Replacement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trace searches the local library, Open Food Facts and USDA FoodData Central when logging food, and can replace a meal's matched items with USDA foods after one explicit confirmation.

**Architecture:** All logic stays in the client (the web frontend served by Fly). A pure `usda-match.js` module handles name matching, candidate merging and portion conversion; `api.js` gains a USDA detail lookup; a new `trace-food-log.js` implements the all-source `log_food` path; `Trace.svelte` delegates `log_food` to it and adds the `replace_meal_with_usda` handler with the existing confirmation dialog.

**Tech Stack:** Svelte 5 (compat syntax), plain ES modules, USDA FoodData Central REST API, Node's built-in test runner.

Spec: `docs/superpowers/specs/2026-12-28-trace-usda-search-design.md`

---

### Task 1: Pure USDA matching module

**Files:**
- Create: `src/lib/usda-match.js`
- Create: `scripts/usda-match.test.js`

- [ ] **Step 1: Write the failing test**

Create `scripts/usda-match.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeName, isConfidentNameMatch, tierRank, pickConfidentUsdaMatch,
  findSingleExactMatch, mergeCandidates, amountInUsdaUnit,
} from '../src/lib/usda-match.js';

test('normalizeName lowercases, trims and collapses spaces', () => {
  assert.equal(normalizeName('  Fried   EGGS '), 'fried eggs');
});

test('confidence folds plurals and drops units, numbers and filler words', () => {
  assert.equal(isConfidentNameMatch('Fried Eggs', 'Egg, whole, cooked, fried'), true);
  assert.equal(isConfidentNameMatch('Walnuts', 'Walnuts, english'), true);
  assert.equal(isConfidentNameMatch('Raisins', 'Raisins, seedless'), true);
  assert.equal(isConfidentNameMatch('Black coffee 250 ml', 'Coffee, brewed'), false);
  assert.equal(isConfidentNameMatch('Black bread', 'Bread, whole-wheat'), false);
  assert.equal(isConfidentNameMatch('the 250 g apple', 'Apple, raw'), true);
});

test('tier order matches the existing USDA ranking', () => {
  assert.ok(tierRank('Foundation') < tierRank('SR Legacy'));
  assert.ok(tierRank('SR Legacy') < tierRank('Survey (FNDDS)'));
  assert.ok(tierRank('Survey (FNDDS)') < tierRank('Branded'));
  assert.ok(tierRank('Branded') < tierRank('Experimental'));
  assert.equal(tierRank('unknown'), 5);
});

test('pickConfidentUsdaMatch prefers the best data type', () => {
  const items = [
    { name: 'Walnuts, black, dried', dataType: 'Branded' },
    { name: 'Walnuts, english', dataType: 'SR Legacy' },
  ];
  assert.equal(pickConfidentUsdaMatch('Walnuts', items).name, 'Walnuts, english');
  assert.equal(pickConfidentUsdaMatch('Black coffee', items), null);
});

test('findSingleExactMatch returns the only exact hit, never an ambiguous or absent one', () => {
  const sources = { local: [{ name: 'Apple' }], off: [{ name: 'Apple' }], usda: [] };
  assert.equal(findSingleExactMatch('apple', sources), null);
  sources.off = [{ name: 'Apple juice' }];
  assert.equal(findSingleExactMatch('apple', sources).source, 'local');
  assert.equal(findSingleExactMatch('banana', sources), null);
});

test('mergeCandidates caps per source first, then fills in source order', () => {
  const mk = (source, n) => Array.from({ length: n }, (_, i) => ({ source, name: `${source}-${i}` }));
  const out = mergeCandidates({ local: mk('local', 4), usda: mk('usda', 3), off: mk('off', 3) }, 'x');
  assert.deepEqual(out.map(c => c.name), ['local-0', 'local-1', 'usda-0', 'usda-1', 'off-0']);
  const exact = mergeCandidates(
    { local: [{ source: 'local', name: 'x' }], off: [{ source: 'off', name: 'x' }], usda: [] },
    'X',
  );
  assert.deepEqual(exact.map(c => c.source), ['local', 'off']);
});

test('amountInUsdaUnit carries compatible amounts and rejects unconvertible ones', () => {
  assert.deepEqual(amountInUsdaUnit({ portion: 30, unit: 'g', quantity: 1 }, { unit: 'g' }), { amount: 30, unit: 'g' });
  assert.deepEqual(amountInUsdaUnit({ portion: 30, unit: 'g', quantity: 1.5 }, { unit: 'g' }), { amount: 45, unit: 'g' });
  assert.deepEqual(amountInUsdaUnit({ portion: 250, unit: 'ml' }, { unit: 'g' }), { amount: 250, unit: 'g' });
  assert.deepEqual(
    amountInUsdaUnit({ portion: 2, unit: 'piece', quantity: 1, alt_units: [{ abbr: 'piece', grams: 2.5 }] }, { unit: 'g' }),
    { amount: 5, unit: 'g' },
  );
  assert.equal(amountInUsdaUnit({ portion: 2, unit: 'piece', quantity: 1 }, { unit: 'g' }), null);
  assert.equal(amountInUsdaUnit({ portion: 30, unit: 'g' }, { unit: 'ml' }), null);
  assert.deepEqual(amountInUsdaUnit({ portion: 30, unit: 'g', density_g_ml: 1.2 }, { unit: 'ml' }), { amount: 25, unit: 'ml' });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/usda-match.test.js`
Expected: FAIL — cannot resolve `../src/lib/usda-match.js`.

- [ ] **Step 3: Write the minimal implementation**

Create `src/lib/usda-match.js`:

```js
// Pure matching helpers for Trace's USDA food search. No DOM/IndexedDB imports.
import { parseAltUnits, unitToGrams, unitSystem } from './units.js';

export const USDA_TYPE_ORDER = [
  'Foundation', 'SR Legacy', 'Survey (FNDDS)', 'Branded', 'Experimental',
];

const UNIT_WORDS = new Set([
  'g', 'gram', 'grams', 'kg', 'mg', 'ml', 'l', 'liter', 'liters', 'litre', 'litres',
  'oz', 'ounce', 'ounces', 'lb', 'lbs', 'pound', 'pounds', 'cup', 'cups', 'tsp',
  'tbsp', 'tablespoon', 'tablespoons', 'teaspoon', 'teaspoons', 'piece', 'pieces',
  'pc', 'pcs', 'slice', 'slices', 'serving', 'servings', 'bottle', 'bottles', 'can',
  'cans', 'fl', 'fluid',
]);
const FILLER_WORDS = new Set(['a', 'an', 'the', 'of', 'and', 'or']);

export function normalizeName(value) {
  return String(value ?? '').toLowerCase().trim().replace(/\s+/g, ' ');
}

function wordTokens(value) {
  const raw = normalizeName(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!raw) return [];
  const out = [];
  for (let w of raw.split(' ')) {
    if (/^\d+(?:[.,]\d+)?$/.test(w)) continue;
    if (UNIT_WORDS.has(w) || FILLER_WORDS.has(w)) continue;
    if (w.length > 3 && w.endsWith('s')) w = w.slice(0, -1);
    if (w) out.push(w);
  }
  return out;
}

export function isConfidentNameMatch(queryName, candidateName) {
  const q = wordTokens(queryName);
  if (!q.length) return false;
  const c = new Set(wordTokens(candidateName));
  return q.every(w => c.has(w));
}

export function tierRank(dataType) {
  const i = USDA_TYPE_ORDER.indexOf(String(dataType || ''));
  return i === -1 ? USDA_TYPE_ORDER.length : i;
}

export function pickConfidentUsdaMatch(queryName, items) {
  if (!Array.isArray(items)) return null;
  let best = null;
  let bestRank = Infinity;
  for (const item of items) {
    if (!item || !isConfidentNameMatch(item.name, queryName)) continue;
    const rank = tierRank(item.dataType);
    if (rank < bestRank) { best = item; bestRank = rank; }
  }
  return best;
}

export function findSingleExactMatch(queryName, sources) {
  const q = normalizeName(queryName);
  const hits = [];
  for (const source of ['local', 'off', 'usda']) {
    for (const item of (sources?.[source] || [])) {
      if (item && normalizeName(item.name) === q) hits.push({ source, item });
    }
  }
  return hits.length === 1 ? hits[0] : null;
}

function orderedCandidates(list, source, query) {
  const q = normalizeName(query);
  return list
    .map((candidate, i) => ({ candidate, i }))
    .sort((a, b) => {
      const ea = normalizeName(a.candidate?.name) === q ? 0 : 1;
      const eb = normalizeName(b.candidate?.name) === q ? 0 : 1;
      if (ea !== eb) return ea - eb;
      if (source === 'usda') {
        const ra = tierRank(a.candidate?.data_type);
        const rb = tierRank(b.candidate?.data_type);
        if (ra !== rb) return ra - rb;
      }
      return a.i - b.i;
    })
    .map(x => x.candidate);
}

export function mergeCandidates(sources, queryName, { limit = 5, perSource = 2 } = {}) {
  const order = ['local', 'usda', 'off'];
  const ordered = {};
  for (const source of order) {
    ordered[source] = orderedCandidates(Array.isArray(sources?.[source]) ? sources[source] : [], source, queryName);
  }
  const out = [];
  const next = { local: 0, usda: 0, off: 0 };
  for (const source of order) {
    while (next[source] < perSource && next[source] < ordered[source].length && out.length < limit) {
      out.push(ordered[source][next[source]++]);
    }
  }
  for (const source of order) {
    while (next[source] < ordered[source].length && out.length < limit) {
      out.push(ordered[source][next[source]++]);
    }
  }
  return out;
}

function altGrams(item, unit) {
  const rows = parseAltUnits(item?.alt_units || item?.altUnits);
  if (!Array.isArray(rows)) return null;
  const hit = rows.find(r => String(r?.abbr || r?.unit || '').toLowerCase() === unit);
  const grams = Number(hit?.grams);
  return Number.isFinite(grams) && grams > 0 ? grams : null;
}

export function amountInUsdaUnit(item, usdaFood) {
  if (!item || !usdaFood) return null;
  const unit = String(item.unit || 'g').toLowerCase();
  const target = String(usdaFood.unit || 'g').toLowerCase();
  if (target !== 'g' && target !== 'ml') return null;
  const portion = Number(item.portion);
  if (!Number.isFinite(portion) || portion <= 0) return null;
  const qRaw = Number(item.quantity);
  const quantity = Number.isFinite(qRaw) && qRaw > 0 ? qRaw : 1;
  const total = portion * quantity;
  if (unit === target) return { amount: total, unit: target };

  const density = Number(item.density_g_ml);
  const hasDensity = Number.isFinite(density) && density > 0;
  const alt = altGrams(item, unit);
  const base = unitToGrams(unit);
  const family = unitSystem(unit);
  if (alt == null && base == null) return null;

  if (target === 'g') {
    let grams;
    if (alt != null) grams = total * alt;
    else if (family === 'ml') grams = total * base * (hasDensity ? density : 1);
    else grams = total * base;
    if (!Number.isFinite(grams) || grams <= 0) return null;
    return { amount: Math.round(grams * 100) / 100, unit: 'g' };
  }

  if (alt == null && family === 'ml') {
    const ml = total * base;
    if (!Number.isFinite(ml) || ml <= 0) return null;
    return { amount: Math.round(ml * 100) / 100, unit: 'ml' };
  }
  if (!hasDensity) return null;
  const grams = alt != null ? total * alt : total * base;
  const ml = grams / density;
  if (!Number.isFinite(ml) || ml <= 0) return null;
  return { amount: Math.round(ml * 100) / 100, unit: 'ml' };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/usda-match.test.js`
Expected: PASS — 7 tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/usda-match.js scripts/usda-match.test.js
git commit -m "feat: add pure USDA matching and portion-conversion helpers for Trace"
```

---

### Task 2: USDA detail lookup and fdc_id

**Files:**
- Modify: `src/lib/api.js` (`USDA._mapProduct` return and the `USDA` object)

- [ ] **Step 1: Add `_fdcId` to mapped USDA foods**

In `USDA._mapProduct`'s returned object add:

```js
      _source:   'usda',
      _fdcId:    item.fdcId || null,
```

- [ ] **Step 2: Add `getByFdcId` next to `lookupBarcode`**

```js
  // Load one product by its FoodData Central id. Search results can be
  // partial; the detail endpoint returns the full nutrient list. Used by
  // Trace to log a candidate pinned by fdc_id and by meal replacement.
  async getByFdcId(fdcId, apiKey) {
    if (!apiKey || !fdcId) return null;
    try {
      const url = _USDA_BASE + '/food/' + encodeURIComponent(String(fdcId)) + '?api_key=' + encodeURIComponent(apiKey);
      const res = await _extFetch(url);
      if (!res.ok) return null;
      const data = await res.json();
      if (!data || !data.fdcId) return null;
      const ss = (data.servingSize && !isNaN(data.servingSize)) ? data.servingSize : 100;
      return this._mapProduct(data, ss);
    } catch (e) {
      console.error('[USDA] Detail lookup failed:', e);
      return null;
    }
  },
```

- [ ] **Step 3: Commit**

```bash
git add src/lib/api.js
git commit -m "feat: add USDA detail lookup for Trace"
```

---

### Task 3: All-source `log_food`

**Files:**
- Create: `src/lib/trace-food-log.js`
- Modify: `src/lib/aiChat.js` (`TOOLS` → `log_food` description and params)
- Modify: `src/components/ai/Trace.svelte` (settings import, `log_food` case, system prompt)

- [ ] **Step 1: Create the food-logging module**

Create `src/lib/trace-food-log.js`:

```js
// Trace's log_food search/logging path. Queries local, OFF and (when
// enabled) USDA, then logs the chosen food with full nutrition.
import { NtApi, API, USDA } from './api.js';
import { usdaEnabled, usdaApiKey } from '../stores/settings.js';
import { addDiaryItem } from '../stores/diary.js';
import { needsFullLookup, offNutritionStatus } from './off-nutrition.js';
import { findSingleExactMatch, mergeCandidates, normalizeName } from './usda-match.js';

function usdaKeyForUser() {
  try {
    if (!usdaEnabled.get()) return '';
    return String(usdaApiKey.get() || '').trim();
  } catch { return ''; }
}

function fdcIdOf(food) {
  if (food && food._fdcId != null) return String(food._fdcId);
  const m = /^fdcId_(\d+)$/.exec(String(food?.barcode || ''));
  return m ? m[1] : null;
}

function candidateOf(source, food) {
  const c = {
    source,
    name: food.name || '',
    brand: food.brand || '',
    portion: food.portion ?? 100,
    unit: food.unit || 'g',
    calories: Number.isFinite(Number(food.nutrition?.calories)) ? Number(food.nutrition.calories) : null,
  };
  if (source === 'usda') {
    c.fdc_id = fdcIdOf(food);
    c.data_type = food.dataType || 'unknown';
  }
  return c;
}

function kcalOf(food, portion, quantity) {
  return Math.round(((food.nutrition?.calories || 0) * ((portion || 100) / (food.portion || 100))) * quantity);
}

async function logLocal(food, ctx) {
  const item = {
    ...food,
    portion: ctx.portionOverride ?? food.portion ?? 100,
    unit: ctx.unitOverride ?? food.unit ?? 'g',
    quantity: ctx.quantity,
  };
  await addDiaryItem(item, ctx.mealIdx, ctx.date);
  return {
    ok: true, date: ctx.date, meal: ctx.mealIdx, meal_name: ctx.mealName,
    food_name: food.name, portion: item.portion, unit: item.unit,
    quantity: ctx.quantity, kcal: kcalOf(food, item.portion, ctx.quantity), source: 'local',
  };
}

async function logOff(hit, ctx) {
  let chosen = hit;
  let info = API.offNutritionInfo(chosen.barcode);
  if (needsFullLookup(info)) {
    const full = await API.fetchProductByCode(chosen.barcode).catch(() => null);
    info = API.offNutritionInfo(chosen.barcode);
    if (full && offNutritionStatus(full, info) === 'ok') chosen = { ...chosen, ...full };
  }
  const status = offNutritionStatus(chosen, info);
  if (status !== 'ok') {
    const preparedOnly = status === 'prepared' || status === 'implausible';
    return {
      no_nutrition: true,
      food_name: chosen.name,
      as_prepared_only: preparedOnly,
      message: `No "as sold" nutrition values for "${chosen.name}"`
        + (preparedOnly ? ', only "as prepared" ones.' : '.')
        + ' Nothing was logged. Tell the user to add it under Foods and enter the label values'
        + (preparedOnly ? ' or use the "as prepared" ones.' : '.'),
    };
  }
  const saved = await NtApi.createFood({ ...chosen, created_at: new Date().toISOString() });
  const item = {
    ...saved,
    unit: ctx.unitOverride ?? saved.unit ?? 'g',
    quantity: ctx.quantity,
  };
  item.portion = ctx.portionOverride ?? saved.portion ?? 100;
  await addDiaryItem(item, ctx.mealIdx, ctx.date);
  return {
    ok: true, date: ctx.date, meal: ctx.mealIdx, meal_name: ctx.mealName,
    food_name: saved.name, portion: item.portion, unit: item.unit,
    quantity: ctx.quantity, kcal: kcalOf(saved, item.portion, ctx.quantity), source: 'off',
  };
}

async function logUsda(hit, ctx) {
  const id = fdcIdOf(hit);
  let food = hit;
  if (id) {
    const full = await USDA.getByFdcId(id, ctx.usdaKey);
    if (!full) return { error: `USDA product ${id} (${hit.name}) could not be loaded. Nothing was logged.` };
    food = full;
  }
  let local = ctx.localFoods || [];
  if (!local.length) { try { local = await NtApi.getFoods(); } catch {} }
  const existing = local.find(f => f.barcode && food.barcode && f.barcode === food.barcode);
  const saved = existing || await NtApi.createFood({ ...food, created_at: new Date().toISOString() });
  const item = {
    ...saved,
    unit: ctx.unitOverride ?? saved.unit ?? 'g',
    quantity: ctx.quantity,
  };
  item.portion = ctx.portionOverride ?? saved.portion ?? 100;
  await addDiaryItem(item, ctx.mealIdx, ctx.date);
  return {
    ok: true, date: ctx.date, meal: ctx.mealIdx, meal_name: ctx.mealName,
    food_name: saved.name, portion: item.portion, unit: item.unit,
    quantity: ctx.quantity, kcal: kcalOf(saved, item.portion, ctx.quantity),
    source: 'usda', fdc_id: id || null, data_type: food.dataType || null,
  };
}

export async function logFoodTool({ query, mealIdx, mealName, quantity, portionOverride, unitOverride, date, source, fdcId }) {
  const foodQuery = String(query || '').trim();
  if (!foodQuery) return { error: 'food name is required.' };
  const ctx = { mealIdx, mealName, quantity, portionOverride, unitOverride, date };
  const usdaKey = usdaKeyForUser();
  ctx.usdaKey = usdaKey;
  const wanted = ['local', 'off', 'usda'].includes(source) ? source : null;
  const fdc = fdcId != null && String(fdcId).trim() ? String(fdcId).trim().replace(/^fdcId_/, '') : '';

  if (fdc) {
    if (!usdaKey) return { error: 'USDA FoodData Central is not enabled or has no API key. Enable Settings → Food Sources → USDA and add the free key first.' };
    const food = await USDA.getByFdcId(fdc, usdaKey).catch(() => null);
    if (!food) return { error: `USDA product ${fdc} could not be loaded. Please search again.` };
    return await logUsda(food, ctx);
  }
  if (wanted === 'usda' && !usdaKey) {
    return { error: 'USDA FoodData Central is not enabled or has no API key. Enable Settings → Food Sources → USDA and add the free key first.' };
  }

  let localFoods = [];
  try { localFoods = (await NtApi.getFoods()) || []; } catch {}
  ctx.localFoods = localFoods;
  const qNorm = normalizeName(foodQuery);
  const searchLocal = !wanted || wanted === 'local';
  const searchOff = !wanted || wanted === 'off';
  const searchUsda = (!wanted || wanted === 'usda') && !!usdaKey;
  const localHits = searchLocal ? localFoods.filter(f => normalizeName(f.name).includes(qNorm)) : [];
  let offHits = [];
  let usdaHits = [];
  const jobs = [];
  if (searchOff) jobs.push(API.searchByName(foodQuery, 1).then(r => { offHits = Array.isArray(r) ? r : []; }).catch(() => {}));
  if (searchUsda) jobs.push(USDA.searchByName(foodQuery, 1, usdaKey).then(r => { usdaHits = Array.isArray(r) ? r : []; }).catch(() => {}));
  await Promise.all(jobs);

  const exact = findSingleExactMatch({ local: localHits, off: offHits, usda: usdaHits }, foodQuery);
  if (exact) {
    try {
      if (exact.source === 'local') return await logLocal(exact.item, ctx);
      if (exact.source === 'off') return await logOff(exact.item, ctx);
      return await logUsda(exact.item, ctx);
    } catch (e) {
      return { error: 'Failed to log food: ' + (e?.message || String(e)) };
    }
  }

  const sources = {
    local: searchLocal ? localHits.map(f => candidateOf('local', f)) : [],
    off: searchOff ? offHits.map(f => candidateOf('off', f)) : [],
    usda: searchUsda ? usdaHits.map(f => candidateOf('usda', f)) : [],
  };
  const candidates = mergeCandidates(sources, foodQuery);
  if (candidates.length) {
    return {
      candidates,
      hint: 'Found candidates across the searched sources. Ask the user which one fits (show name, brand, calories and source; USDA entries carry the most complete vitamins/minerals and their data_type). Then call log_food again with the chosen name and source; for a USDA candidate also pass fdc_id.',
    };
  }
  const sourceNames = [
    searchLocal ? 'the local food catalog' : null,
    searchOff ? 'Open Food Facts' : null,
    searchUsda ? 'USDA FoodData Central' : null,
  ].filter(Boolean).join(', ');
  return {
    no_match: true,
    suggestion: `No match for "${foodQuery}" in ${sourceNames || 'any enabled food source'}. The user should add the food via the Foods tab — scan a barcode or tap "+" — then ask again.`,
  };
}
```

- [ ] **Step 2: Extend the `log_food` tool schema**

In `src/lib/aiChat.js` replace the `log_food` description with:

```js
    description: 'Log a REAL FOOD entry to the user\'s diary with full nutrition (protein, carbs, fat, fiber, sodium, vitamins, etc. — NOT just calories). USE THIS — not log_quick_calories — whenever the user NAMES a food they want to log.\n\nSEARCHES ALL ENABLED SOURCES: (1) the user\'s local food catalog; (2) Open Food Facts (via the local mirror when enabled); (3) USDA FoodData Central when Settings → Food Sources → USDA is enabled with an API key. If exactly one exact name match exists across the searched sources it is logged automatically. Otherwise return candidates with a `source` field (local/off/usda); USDA candidates also carry `fdc_id` and `data_type`. Present them to the user and ask which one fits, then call log_food again with the chosen name and `source`; for a USDA candidate also pass its `fdc_id`. USDA entries usually carry the most complete vitamins and minerals.\n\nRETURN SHAPES:\n- {ok: true, meal_name, food_name, kcal, source, ...} — logged. Use meal_name from the result when confirming.\n- {candidates: [...]} — multiple plausible matches across sources. Show names, source and calories; then call log_food again with the chosen name and source (and fdc_id for USDA).\n- {no_match: true, suggestion} — nothing found; tell the user to add it via the Foods tab.\n- {no_nutrition: true, ...} — Open Food Facts has no "as sold" nutrition; relay the message and do not force it in.\n- {error: "..."} — relay verbatim.\n\nDO NOT CALL THIS TOOL when the user wants a food SAVED rather than LOGGED; use propose_food instead.',
```

and add these two properties to `log_food`'s `parameters` properties:

```js
        source: {
          type: 'string',
          enum: ['local', 'off', 'usda'],
          description: 'Optional source to pin after a candidates result: "local" searches only the local foods, "off" only Open Food Facts, "usda" only USDA FoodData Central.',
        },
        fdc_id: {
          type: 'string',
          description: 'Optional USDA FoodData Central id of the chosen candidate. When passed, log_food fetches that exact product (full vitamin/mineral detail) and logs it. Requires USDA enabled with a key.',
        },
```

- [ ] **Step 3: Delegate the `log_food` handler in Trace**

Replace the entire existing `case 'log_food': { ... }` block in `src/components/ai/Trace.svelte` with:

```js
        case 'log_food': {
          const foodQuery = String(args?.food || '').trim();
          if (!foodQuery) return { error: 'food name is required.' };
          const mealIdxRaw = args?.meal;
          if (mealIdxRaw == null) return { error: 'meal index is required. Match the user\'s named meal to the YOUR MEALS list in the system prompt.' };
          if (!Number.isFinite(Number(mealIdxRaw))) return { error: 'meal must be a numeric index.' };
          const mNames = mealNames.get() || ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
          const mealIdx = Math.max(0, Math.min(mNames.length - 1, Math.round(Number(mealIdxRaw))));
          const mealName = mNames[mealIdx] || `Meal ${mealIdx + 1}`;
          const quantity = (() => {
            const q = Number(args?.quantity);
            return Number.isFinite(q) && q > 0 ? q : 1;
          })();
          const portionOverride = (() => {
            const p = Number(args?.portion);
            return Number.isFinite(p) && p > 0 ? p : null;
          })();
          const unitOverride = typeof args?.unit === 'string' && args.unit.trim() ? args.unit.trim() : null;
          const date = (typeof args?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)) ? args.date : localDateStr();
          const { logFoodTool } = await import('../../lib/trace-food-log.js');
          try {
            return await logFoodTool({
              query: foodQuery, mealIdx, mealName, quantity, portionOverride,
              unitOverride, date, source: args?.source, fdcId: args?.fdc_id,
            });
          } catch (e) {
            return { error: 'Failed to log food: ' + (e?.message || String(e)) };
          }
        }
```

In the Trace settings import line add `usdaEnabled, usdaApiKey` (needed by Task 4).

- [ ] **Step 4: Update the Trace system prompt**

In the `LOGGING A REAL FOOD` section replace the search-order bullet with:

```text
- Pass the food name as the user said it. log_food searches the local catalog, Open Food Facts and USDA FoodData Central (when USDA is enabled with a key) on every call. USDA entries carry the most complete vitamins and minerals.
```

and replace the candidates bullet with:

```text
- If the tool returns \`candidates\`, present the names, source and calories back to the user and ask which one fits; then call log_food again with the chosen \`food\` name and its \`source\`, and for a USDA candidate also \`fdc_id\`.
```

- [ ] **Step 5: Check syntax and commit**

Run: `node --check src/lib/trace-food-log.js && node --check src/lib/aiChat.js`
Expected: exit code 0.

```bash
git add src/lib/trace-food-log.js src/lib/aiChat.js src/components/ai/Trace.svelte
git commit -m "feat: log_food searches local, OFF and USDA for Trace"
```

---

### Task 4: Meal replacement with confirmation

**Files:**
- Modify: `src/lib/aiChat.js` (`TOOLS` — add `replace_meal_with_usda`)
- Modify: `src/components/ai/Trace.svelte` (new handler case, prompt paragraph)
- Create: `scripts/trace-usda.test.js`

- [ ] **Step 1: Add the tool schema after `log_food`**

```js
  {
    name: 'replace_meal_with_usda',
    description: 'Replace the ordinary food entries of one meal with matching USDA FoodData Central foods. Use ONLY when the user explicitly asks to re-log, replace or switch a meal to USDA ("перелогинь завтрак по USDA"). Requires the user\'s USDA FoodData Central key to be enabled. It leaves quick-calorie entries, unmatched foods and foods whose amount cannot be converted to grams/ml unchanged. The client shows a confirmation listing old -> new before anything is written. Use the meal index from YOUR MEALS. Do not claim anything changed when the result is cancelled or has no replacements.',
    parameters: {
      type: 'object',
      properties: {
        meal: { type: 'number', description: 'Meal index per YOUR MEALS in the system prompt. NEVER hardcode 0=breakfast/1=lunch/etc.' },
        date: { type: 'string', description: 'Optional YYYY-MM-DD; defaults to today.' },
      },
      required: ['meal'],
    },
  },
```

- [ ] **Step 2: Add the handler after the `log_food` case**

```js
        case 'replace_meal_with_usda': {
          const mealIdxRaw = args?.meal;
          if (mealIdxRaw == null) return { error: 'meal index is required. Match the user\'s named meal to the YOUR MEALS list in the system prompt.' };
          if (!Number.isFinite(Number(mealIdxRaw))) return { error: 'meal must be a numeric index.' };
          const mNames = mealNames.get() || ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
          const mealIdx = Math.max(0, Math.min(mNames.length - 1, Math.round(Number(mealIdxRaw))));
          const mealName = mNames[mealIdx] || `Meal ${mealIdx + 1}`;
          const date = (typeof args?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)) ? args.date : localDateStr();
          let usdaKey = '';
          try { if (usdaEnabled.get()) usdaKey = String(usdaApiKey.get() || '').trim(); } catch {}
          if (!usdaKey) return { error: 'USDA FoodData Central is not enabled or has no API key. Enable Settings → Food Sources → USDA and add the free key first.' };

          let entry;
          try { entry = await NtApi.getDiaryDate(date); } catch (e) {
            return { error: 'Could not read the diary for ' + date + ': ' + (e?.message || String(e)) };
          }
          const items = Array.isArray(entry?.items) ? entry.items : [];
          const mealItems = items.map((it, index) => ({ it, index }))
            .filter(({ it }) => Number(it?.meal ?? 0) === mealIdx && it?.type !== 'quick_calories');

          const { pickConfidentUsdaMatch, amountInUsdaUnit } = await import('../../lib/usda-match.js');
          const { USDA } = await import('../../lib/api.js');
          const { buildDiaryWritePayload, _newUuid, currentDate, loadEntry } = await import('../../stores/diary.js');
          const planned = [];
          const left = [];
          for (const { it } of mealItems) {
            const name = String(it?.name || '').trim();
            if (!name) { left.push({ name: '(unnamed)', reason: 'no name' }); continue; }
            let hits = [];
            try { hits = await USDA.searchByName(name, 1, usdaKey); } catch {}
            const match = pickConfidentUsdaMatch(name, hits);
            if (!match) { left.push({ name, reason: 'no confident USDA match' }); continue; }
            const conv = amountInUsdaUnit(it, match);
            if (!conv) { left.push({ name, usda_name: match.name, reason: 'amount in ' + (it.unit || 'g') + ' cannot be converted to ' + (match.unit || 'g') }); continue; }
            if (!it.uuid) { left.push({ name, reason: 'missing item id' }); continue; }
            planned.push({ old: it, match, amount: conv.amount, unit: conv.unit });
          }

          const fmtLeft = () => left.map(x => `- ${x.name}: ${x.reason}${x.usda_name ? ' (' + x.usda_name + ')' : ''}`);
          if (!planned.length) {
            return { ok: true, date, meal: mealIdx, meal_name: mealName, replaced: [], left: fmtLeft(),
              message: 'No confident USDA matches with convertible amounts; nothing was changed.' };
          }

          const kcal = m => Math.round(Number(m.nutrition?.calories) || 0);
          const message = `Replace these ${mealName} items (${date}) with USDA foods?\n\n`
            + planned.map(p => `- ${p.old.name} → ${p.match.name} [${p.match.dataType || 'unknown'}, ${kcal(p.match)} kcal/100${p.match.unit || 'g'}], amount ${p.amount} ${p.unit}`).join('\n')
            + (left.length ? `\n\nLeft unchanged:\n${fmtLeft().join('\n')}` : '');
          const confirmed = await confirmDialog({ title: 'Replace with USDA foods', message,
            confirmText: 'Replace', cancelText: 'Cancel', dangerous: true });
          if (!confirmed) return { cancelled: true, date, meal: mealIdx, meal_name: mealName };

          try {
            let localFoods = [];
            try { localFoods = (await NtApi.getFoods()) || []; } catch {}
            const byBarcode = new Map(localFoods.filter(f => f.barcode).map(f => [f.barcode, f]));
            const newItems = [];
            const replaced = [];
            for (const p of planned) {
              let saved = p.match.barcode ? byBarcode.get(p.match.barcode) : null;
              if (!saved) {
                saved = await NtApi.createFood({ ...p.match, created_at: new Date().toISOString() });
                if (saved?.barcode) byBarcode.set(saved.barcode, saved);
              }
              newItems.push({
                ...saved, portion: p.amount, unit: p.unit, quantity: 1, uuid: _newUuid(),
                meal: mealIdx, addedAt: new Date().toISOString(),
                food_server_id: typeof saved.id === 'number' ? saved.id : null,
              });
              replaced.push({ from: p.old.name, to: p.match.name, fdc_id: p.match._fdcId || null,
                data_type: p.match.dataType || null, amount: p.amount, unit: p.unit });
            }
            const removed = new Set(planned.map(p => p.old.uuid));
            const payload = buildDiaryWritePayload({
              items: [...items.filter(it => !removed.has(it.uuid)), ...newItems],
              body_stats: entry.body_stats || entry.bodyStats || {},
              water: Array.isArray(entry.water) ? entry.water : [],
              notes: typeof entry.notes === 'string' ? entry.notes : '',
              deleted_uuids: { items: [...removed], water: [] },
            });
            await NtApi.saveDiaryDate(date, payload);
            let viewDate = null; currentDate.subscribe(v => viewDate = v)();
            if (viewDate === date) await loadEntry(date);
            return { ok: true, date, meal: mealIdx, meal_name: mealName, replaced, left: fmtLeft() };
          } catch (e) {
            return { error: 'Failed to replace the meal from USDA: ' + (e?.message || String(e)) };
          }
        }
```

- [ ] **Step 3: Add the confirmation prompt paragraph**

After the `LOGGING A REAL FOOD` paragraph in `buildSystemPrompt`, add:

```text
REPLACING A MEAL WITH USDA — When the user explicitly asks to re-log, replace or switch a meal to USDA ("перелогинь завтрак по USDA"), call replace_meal_with_usda with that meal's index. It finds confident USDA matches, leaves unmatched items and unconvertible amounts unchanged, and shows a confirmation dialog; nothing changes until the user confirms. Never say the meal was replaced when the tool returns {cancelled:true} or no replacements. After confirmation, report what was replaced and what was left unchanged from the tool result.
```

- [ ] **Step 4: Add static wiring tests**

Create `scripts/trace-usda.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const aiChat = read('src/lib/aiChat.js');
const trace = read('src/components/ai/Trace.svelte');
const api = read('src/lib/api.js');
const logModule = read('src/lib/trace-food-log.js');

test('log_food schema pins source and USDA fdc_id and mentions USDA search', () => {
  assert.match(aiChat, /name: 'log_food'[\s\S]*?source:\s*\{\s*type: 'string',\s*enum: \['local', 'off', 'usda'\]/);
  assert.match(aiChat, /name: 'log_food'[\s\S]*?fdc_id:\s*\{/);
  assert.match(aiChat, /USDA FoodData Central/);
  assert.doesNotMatch(aiChat, /USDA is NOT searched here/);
});

test('replace_meal_with_usda is a schema tool requiring meal', () => {
  assert.match(aiChat, /name:\s*'replace_meal_with_usda',[\s\S]*?required:\s*\['meal'\]/);
});

test('Trace delegates log_food and confirms USDA meal replacement', () => {
  assert.match(trace, /case 'log_food'[\s\S]*?logFoodTool\(/);
  assert.match(trace, /case 'replace_meal_with_usda'[\s\S]*?confirmDialog\(\{[\s\S]*?confirmText: 'Replace'/);
});

test('Trace prompt documents USDA replacement', () => {
  assert.match(trace, /REPLACING A MEAL WITH USDA/);
  assert.match(trace, /replace_meal_with_usda/);
});

test('USDA detail lookup exists', () => {
  assert.match(api, /async getByFdcId\(/);
  assert.match(api, /\/foods\/'\s*\+\s*encodeURIComponent/);
});

test('the logging module queries all sources and pins USDA by id', () => {
  assert.match(logModule, /API\.searchByName/);
  assert.match(logModule, /USDA\.searchByName/);
  assert.match(logModule, /USDA\.getByFdcId/);
  assert.match(logModule, /NtApi\.getFoods/);
  assert.match(logModule, /findSingleExactMatch/);
  assert.match(logModule, /mergeCandidates/);
});
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `node --test scripts/usda-match.test.js scripts/trace-usda.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/lib/aiChat.js src/components/ai/Trace.svelte scripts/trace-usda.test.js
git commit -m "feat: Trace can replace a meal with confirmed USDA matches"
```

---

### Task 5: Verify and deploy the web frontend

- [ ] **Step 1: Targeted tests and syntax checks**

Run: `node --test scripts/usda-match.test.js scripts/trace-usda.test.js`
Run: `node --check src/lib/usda-match.js && node --check src/lib/trace-food-log.js && node --check src/lib/api.js && node --check src/lib/aiChat.js`
Expected: tests pass; syntax checks exit 0.

- [ ] **Step 2: Full suite when dependencies are installed**

`npm ci`, `npm ci --prefix server`, `npm test`. In this workspace without node_modules, the targeted tests are the local gate.

- [ ] **Step 3: Deploy**

Run: `fly deploy --remote-only --app nutritrace`. Expected: build succeeds, machine healthy, `GET https://nutritrace.fly.dev/` is 200.

- [ ] **Step 4: Manual web check**

1. Ask Trace to log a food with no local match; candidates show `source` and USDA `data_type`; log a USDA candidate and verify vitamins/minerals in the summary.
2. Ask "перелогинь завтрак по USDA". The dialog shows old → new and left items. Cancel changes nothing; confirming replaces only matched items and leaves the rest.
- [ ] **Step 5: Report**

Record commit SHAs, deployed version, tests run and manual results.

---

Implementation note (2026-12-28): diary items store nutrition per serving and `Nutrition.calculate` multiplies it by `quantity` only. `scaleNutrition(nutrition, factor)` in `src/lib/usda-match.js` therefore scales the food's nutrition to the consumed portion/unit before `addDiaryItem` / replacement writes a new item. The handler snippets above that build diary items directly must use that helper.
