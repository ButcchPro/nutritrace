# Omega-3 (EPA+DHA) Implementation Plan

Status: complete (2026-12-28); deployed as machine version 9.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Track combined EPA+DHA as one built-in milligram nutrient, import it from USDA and Open Food Facts, and set one 500 mg daily minimum goal.

**Architecture:** Add `epa-dha` to the built-in `NUTRIMENTS` list, so every nutrient-driven screen and import path picks it up. Both source mappers keep their existing per-source tables but accumulate two source entries into that one field and convert grams to milligrams. The goal is ordinary profile data; no synthetic nutrient or schema migration is needed.

**Tech Stack:** Svelte 5, Vite 6, Node test runner, Fly.io SQLite profile.

---

### Task 1: Add the built-in field and editor support

**Files:**
- Modify: `src/lib/nutrition.js`
- Modify: `src/routes/FoodEditor.svelte`
- Modify: `src/lib/notifications.js`
- Create: `scripts/omega3-epa-dha.test.js`

- [x] **Step 1: Write failing tests for the field definition and editor text**

Create `scripts/omega3-epa-dha.test.js` with these tests:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NUTRIMENTS, Nutrition } from '../src/lib/nutrition.js';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const editor = read('src/routes/FoodEditor.svelte');

test('Omega-3 (EPA+DHA) is one built-in milligram nutrient, distinct from total PUFA', () => {
  const n = NUTRIMENTS.find(x => x.id === 'epa-dha');
  assert.ok(n, 'epa-dha must be a built-in nutrient');
  assert.equal(n.label, 'Omega-3 (EPA+DHA)');
  assert.equal(n.unit, 'mg');
  assert.equal(n.category, 'macro');
  assert.equal(n.default, true);
  assert.equal(n.dv, null);
  assert.ok(NUTRIMENTS.some(x => x.id === 'polyunsaturated-fat'));
  assert.equal(NUTRIMENTS.some(x => x.id === 'epa' || x.id === 'dha'), false,
    'the chosen design stores one combined field, not two');
});

test('the editor shows the field, scans it in mg and scales it like other nutrients', () => {
  assert.match(editor, /'epa-dha': ''/);
  assert.match(editor, /epa-dha \(mg, combined EPA \+ DHA; add them together if the label lists both\)/);
  const item = Nutrition.calculate({ nutrition: { calories: 100, 'epa-dha': 500 }, quantity: 2 });
  assert.equal(item['epa-dha'], 1000);
});
```

- [x] **Step 2: Run the test to see it fail**

Run: `node --test scripts/omega3-epa-dha.test.js`

Expected: FAIL — no `epa-dha` in `NUTRIMENTS`; Food Editor lacks the initial field and prompt line.

- [x] **Step 3: Add the nutrient definition**

In `src/lib/nutrition.js`, after the `proteins` row and before the vitamin rows, add:

```js
  // Long-chain omega-3: the sum of EPA and DHA only (not ALA and not total
  // polyunsaturated fat). Stored in mg; sources publish both fatty acids in g.
  { id: 'epa-dha',       label: 'Omega-3 (EPA+DHA)', unit: 'mg', category: 'macro', default: true,  bold: false, dv: null },
```

- [x] **Step 4: Add Food Editor and notification support**

In `src/routes/FoodEditor.svelte`, add `'epa-dha': ''` to the initial `food` object beside `proteins`, and add this line to `_buildLabelMessages` after the proteins line:

```js
      '  proteins (g), epa-dha (mg, combined EPA + DHA; add them together if the label lists both),',
```

In `src/lib/notifications.js`, add to `GOAL_LABELS`:

```js
  'epa-dha': 'Omega-3 (EPA+DHA)',
```

and add to `GOAL_UNITS`:

```js
  'epa-dha': 'mg',
```

- [x] **Step 5: Run the tests and verify the definition**

Run: `node --test scripts/omega3-epa-dha.test.js`

Expected: PASS (2 tests at this stage).

Run: `node --test scripts/usda-match.test.js scripts/trace-usda.test.js scripts/trace-diary-edit.test.js`

Expected: all existing focused tests still pass.

### Task 2: Map USDA and Open Food Facts into the combined field

**Files:**
- Modify: `src/lib/api.js`
- Modify: `scripts/omega3-epa-dha.test.js`

- [x] **Step 1: Add failing mapper tests**

Append to `scripts/omega3-epa-dha.test.js`:

```js
const api = read('src/lib/api.js');

function usdaMapper() {
  const table = api.slice(
    api.indexOf('const _USDA_NUTRIENT_MAP = {'),
    api.indexOf('\n};', api.indexOf('const _USDA_NUTRIENT_MAP = {')) + 3,
  );
  const sig = '  _mapProduct(item, servingSize) {';
  const start = api.indexOf(sig) + sig.length;
  const end = api.indexOf('\n  },\n', start);
  assert.ok(start > sig.length && end > start, 'USDA mapper extractable');
  const body = api.slice(start, end);
  return new Function('Nutrition', `${table}\nreturn { _mapProduct(item, servingSize) { ${body}\n} };`)(Nutrition);
}

function offMapper() {
  const table = api.slice(
    api.indexOf('const _OFF_NUTRIENTS = ['),
    api.indexOf('];', api.indexOf('const _OFF_NUTRIENTS = [')) + 2,
  );
  const registry = api.slice(api.indexOf('const _OFF_INFO_MAX'), api.indexOf('const API = {'));
  const sig = '  _mapOFFProduct(p, { full = false } = {}) {';
  const start = api.indexOf(sig) + sig.length;
  const end = api.indexOf('\n  }\n', start);
  assert.ok(start > sig.length && end > start, 'OFF mapper extractable');
  const body = api.slice(start, end);
  const make = new Function(
    'offProductName', '_getOffSearchLanguage', 'localStorage', 'Nutrition',
    'asSoldNutriments', '_extFetch', 'settingPrefix',
    `${table}\n${registry}\nreturn { _mapOFFProduct(p, { full = false } = {}) { ${body}\n} };`,
  );
  return make(() => 'Test fish oil', () => 'en', { getItem: () => null }, Nutrition,
    () => ({}), async () => ({ ok: false }), () => 'wl_');
}

test('USDA EPA and DHA are accumulated in mg, not total PUFA', () => {
  const mapped = usdaMapper()._mapProduct({
    description: 'Test fish', fdcId: 1,
    foodNutrients: [
      { nutrientId: 1278, value: 0.5 }, // EPA, g
      { nutrientId: 1272, value: 0.25 }, // DHA, g
    ],
  }, 100);
  assert.equal(mapped.nutrition['epa-dha'], 750);
  assert.equal(mapped.nutrition['polyunsaturated-fat'], undefined);
});

test('OFF EPA and DHA are accumulated in mg and recorded as present', () => {
  const mapped = offMapper()._mapOFFProduct({
    product_name: 'Test fish oil', code: '1', nutrition_data_per: '100g',
    nutriments: {
      'energy-kcal_100g': 900,
      'eicosapentaenoic-acid_100g': 0.5,
      'docosahexaenoic-acid_100g': 0.25,
    },
  });
  assert.equal(mapped.nutrition['epa-dha'], 750);
  assert.ok(mapped._offPresent.includes('epa-dha'));
});

test('OFF prepared values also accumulate EPA and DHA', () => {
  const mapped = offMapper()._mapOFFProduct({
    product_name: 'Test fish oil', code: '2',
    nutrition_data_per: '100g', nutrition_data_prepared_per: '100g',
    nutriments: {
      'eicosapentaenoic-acid_prepared_100g': 0.5,
      'docosahexaenoic-acid_prepared_100g': 0.25,
    },
  });
  assert.equal(mapped._offPreparedOnly, true);
  assert.equal(mapped._offPrepared.nutrition['epa-dha'], 750);
  assert.ok(mapped._offPrepared.present.includes('epa-dha'));
});
```

- [x] **Step 2: Run the tests to see them fail**

Run: `node --test scripts/omega3-epa-dha.test.js`

Expected: the three mapping tests fail because the source tables do not contain EPA/DHA and the loops overwrite duplicate target ids.

- [x] **Step 3: Add the Open Food Facts mapping and accumulation**

In `_OFF_NUTRIENTS` add:

```js
  ['epa-dha', 'eicosapentaenoic-acid', 1000],
  ['epa-dha', 'docosahexaenoic-acid', 1000],
```

In both the as-sold loop and the prepared-values loop, replace the assignment with accumulation:

```js
      nutrition[id] = (nutrition[id] || 0) + g(key, mult);
      if (has(key)) present.add(id);
```

```js
        pNutrition[id] = (pNutrition[id] || 0) + pg(key, mult);
        if (pHas(key)) pPresent.add(id);
```

- [x] **Step 4: Add the USDA mapping with unit conversion**

In `_USDA_NUTRIENT_MAP`, add:

```js
  1278: { key: 'epa-dha', scale: 1000 }, // PUFA 20:5 n-3 (EPA), g → mg
  1272: { key: 'epa-dha', scale: 1000 }, // PUFA 22:6 n-3 (DHA), g → mg
```

In `_mapProduct`, replace the per-nutrient assignment with table lookup plus accumulation:

```js
      const mapped = _USDA_NUTRIENT_MAP[nid];
      const key = typeof mapped === 'string' ? mapped : mapped?.key;
      const scale = typeof mapped === 'object' && mapped ? (mapped.scale || 1) : 1;
      const raw = fn.value != null ? fn.value : fn.amount;
      if (key && raw != null) {
        nutrition[key] = Math.round(((nutrition[key] || 0) + Number(raw) * factor * scale) * 10000) / 10000;
      }
```

- [x] **Step 5: Run the focused tests and build**

Run: `node --test scripts/omega3-epa-dha.test.js scripts/off-nutrition-sets.test.js scripts/off-refresh.test.js scripts/off-prepared.test.js`

Expected: all tests in the omega3 file pass. Note local Windows line endings may make older slice-based tests fail independently; run them with normalized source if needed and do not claim a full-suite pass without evidence.

Run: `npm run build`

Expected: Vite build completes and writes `dist/`.

### Task 3: Set the goal and visibility, deploy, and verify

**Files:**
- No repo files.
- Modify remote `/data/db/nutritrace.db` after an online backup.

- [x] **Step 1: Commit the implementation**

```bash
git add src/lib/nutrition.js src/routes/FoodEditor.svelte src/lib/notifications.js src/lib/api.js scripts/omega3-epa-dha.test.js docs/superpowers/specs/2026-12-28-omega-3-epa-dha-design.md docs/superpowers/plans/2026-12-28-omega-3-epa-dha-plan.md
git -c user.name='Andrey Obushev' -c user.email='andrey.obushev@gmail.com' commit -m 'feat: add combined Omega-3 (EPA+DHA) nutrient'
```

- [x] **Step 2: Deploy and verify the web build**

Run: `flyctl deploy --remote-only --app nutritrace`

Then fetch `https://nutritrace.fly.dev/`, locate the current JS bundle, and verify it contains `Omega-3 (EPA+DHA)`, `eicosapentaenoic-acid` and `docosahexaenoic-acid`.

- [x] **Step 3: Back up the profile database and add the goal**

Use the existing Fly SSH + `better-sqlite3` pattern. First `VACUUM INTO` a backup such as `/data/db/nutritrace-before-omega-3.db`. Then update only the user's:

- `user_settings.goals`: add
  `epa-dha: { sharedGoal: true, isMin: true, isPercent: false, autoAdjust: false, showInDiary: true, showInStats: true, days: [500,500,500,500,500,500,500], min: 500 }`;
- `user_settings.visibleNutriments`: append `epa-dha` if absent.

Set `updated_at` on both changed rows.

- [x] **Step 4: Verify in the database**

Read back the goal, the visible list and confirm `epa-dha` appears once. Do not print any API keys or other secrets.
