# Trace — USDA search and meal replacement

- Date: 2026-12-28
- Status: approved by the owner
- Scope: web frontend served by the Fly deployment only. The Android APK bundles its own frontend and is out of scope for this change.

## Problem

Trace's `log_food` searches the user's food library and Open Food Facts, never USDA FoodData Central. Most Open Food Facts entries lack micronutrients, so Trace cannot log a meal that fills the vitamin/mineral panel. The USDA key is already configured (`usdaEnabled`, `usdaApiKey` in user settings). The owner also wants one command to replace a meal's entries with USDA matches, with an explicit confirmation first.

## Behaviour

### `log_food`

1. On every call with a non-empty name, query all enabled sources: the local food catalog, Open Food Facts, and USDA when `usdaEnabled` is true and a non-empty `usdaApiKey` is stored.
2. Normalise names (lowercase, trim, collapse whitespace). If exactly one result across all sources has an exact name match, log it without asking.
3. Otherwise return `candidates`: up to five entries merged from the sources that returned results. Each source contributes at most two first — local, then USDA in quality order (Foundation, SR Legacy, Survey (FNDDS), Branded, Experimental, unknown), then Open Food Facts — and the remaining slots are filled in the same source order. Each candidate: `source` (`local` | `off` | `usda`), `name`, `brand`, `portion`, `unit`, `calories`, plus `fdc_id` and `data_type` for USDA. The model asks the user which candidate to log.
4. `log_food` accepts optional `source` and `fdc_id`. With a `fdc_id` (and optionally `source: 'usda'`), it fetches that product with `USDA.getByFdcId`, saves it to the food library and logs a diary item, preserving the existing portion/quantity handling. A candidate list with a single exact USDA match may be pinned with `fdc_id` alone.
5. USDA is skipped silently when disabled or keyless. A single partial local match is no longer auto-picked; only a single exact match is.
6. If nothing matches, return the existing `no_match` shape.

### `replace_meal_with_usda`

New tool, arguments `{ meal: number, date?: YYYY-MM-DD }` (date defaults to today; `meal` is the index in the user's current meal layout). The system prompt tells the model to call it when the user asks to re-log a meal from USDA.

1. Refuse with an explanatory error when USDA is disabled or has no key.
2. Read the meal's items. Skip quick-calorie entries; every other item in the meal is a candidate for matching.
3. For each item, search USDA by the item name.
   - A confident match requires every meaningful word of the item name to occur in the USDA description. Both sides are lowercased, stripped of punctuation, numbers and unit words, articles and conjunctions (`a`, `an`, `the`, `of`, `and`, `or`), and a trailing plural `s` is folded on words longer than three characters.
   - Prefer data types Foundation, SR Legacy, Survey (FNDDS), Branded, Experimental, unknown. Among confident matches pick the best tier; ties go to the existing USDA ranking.
   - Convert the old amount to the USDA food's unit using the old item's stored `alt_units`, `nutrition_basis`, `density_g_ml` and the shared conversions in `src/lib/units.js`. If the amount cannot be converted (for example pieces with no gram conversion), treat the item as unmatched.
4. Build a plan with `replace[]` and `left[]` (unmatched or unconvertible). Show the existing `confirmDialog` with a readable list of old → new (USDA name, data type, kcal) and the left items. Use `dangerous: true`; the confirm button says "Replace", the cancel button "Cancel".
5. On Cancel return `{ cancelled: true }` and change nothing.
6. On Confirm:
   - For each replacement reuse an existing local food with barcode `fdcId_<id>` or create one with `NtApi.createFood` from the mapped USDA food.
   - Load the diary day for the requested date and save it with `buildDiaryWritePayload`: remove only the matched old items, add new items with fresh UUIDs in the same meal, `portion`/`unit`/`quantity` from the conversion, `nutrition` pre-scaled to the consumed amount (diary math multiplies the stored per-serving nutrition by quantity only), `addedAt` and `food_server_id` as `addDiaryItem` does. Send the removed UUIDs in `deleted_uuids.items` so other devices drop them. Save via `NtApi.saveDiaryDate`.
   - Refresh the diary store when the saved date is the store's current date (`loadEntry`) so the UI shows the change.
   - Return `{ ok: true, replaced: [...], left: [...] }`.
7. A USDA or network error returns an error and applies nothing. Partial data is never written.

Matching in this flow is deterministic; the model chooses nothing. The confirmation dialog shows both old and new names, so a wrong match can be cancelled.

## Technical notes

- `USDA._mapProduct` already maps USDA nutrients (vitamins/minerals via `_USDA_NUTRIENT_MAP`) to per-100 g/ml nutrition and sets `barcode: 'fdcId_<id>'`. Extend its result with `fdc_id` and add `getByFdcId(fdcId, apiKey)` which GETs `/food/{fdcId}` and maps through `_mapProduct`. `_extFetch` already handles browser CORS and Android.
- New `src/lib/usda-match.js`: pure functions for name normalisation, word-coverage confidence, data-type ranking, candidate merge/limit and amount conversion decision. No DOM/IndexedDB imports so Node can test it.
- `scaleNutrition(nutrition, factor)` in `usda-match.js` scales a food's per-serving nutrition to a different portion/unit before it becomes a diary item, keeping `_derived` metadata intact. Used by both all-source logging and replacement.
- `src/lib/aiChat.js`: update the `log_food` description/schema (all three sources, USDA needs enabled+key, how `fdc_id` pins a USDA candidate) and add `replace_meal_with_usda` to `TOOLS`.
- `src/components/ai/Trace.svelte`: extend the `log_food` handler; add the new tool case; use `confirmDialog`; update the system prompt (use the replace tool when asked to re-log a meal from USDA; USDA carries vitamins/minerals).
- No server or database changes. Both tools run in the client, USDA is called from the browser, and the key is already a per-user setting. Existing diary entries are not enriched retroactively.

## Verification

- `scripts/usda-match.test.js`: normalisation, exact-match selection across sources, confidence yes/no, tier order, candidate merge/limit, amount-conversion skip.
- `scripts/trace-usda.test.js`: static wiring in the repository's existing style — the tool schema and params exist, the handlers use `confirmDialog`/`getByFdcId`, the prompt mentions the replacement flow.
- `npm test` (after installing both package trees); run the new tests locally where dependencies allow.
- Manual web check on nutritrace.fly.dev after deploy: candidates show sources and USDA `data_type`; a chosen USDA item logs with vitamins; "перелогинь завтрак по USDA" lists matches/leftovers; Cancel changes nothing; Confirm replaces only matched items; the nutrition summary shows the new micronutrients.

## Out of scope

- Rebuilding and distributing an Android APK; the frontend is bundled there and is a separate step.
- MCP tools, the public API and retroactive enrichment of old diary rows.
- USDA settings UI changes or server-side `USDA_API_KEY` support.
