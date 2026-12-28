# Omega-3 (EPA+DHA) as one built-in nutrient

Date: 2026-12-28

Status: implemented; initial build deployed as machine version 9. A same-day
follow-up (below) was deployed as machine version 10.

## Problem

NutriTrace has no omega-3 nutrient, so EPA and DHA from USDA and Open Food
Facts are ignored and there is no way to track a combined omega-3 goal.

## Chosen design

Add **one** built-in nutrient:

- id: `epa-dha`
- label: `Omega-3 (EPA+DHA)`
- unit: `mg`
- category: `macro`
- `default: true` so it is available in the editor, nutrition facts,
  diary summary and default statistics.

The stored value is the sum of **EPA and DHA only**. It is not total
omega-3 (ALA is not included) and it is not total polyunsaturated fat.
The existing `polyunsaturated-fat` field keeps its current meaning (all
PUFA, in grams) and is not changed or reused.

EPA and DHA are not stored as separate built-in fields. One field matches
the user's choice and keeps manual entry, imports, goals and reports on
one value.

## Data sources

### Manual entry and label scan

The Food Editor shows the field in mg. The label-scan prompt asks for
`epa-dha` in mg and tells the model to add EPA and DHA when the label
lists both.

### USDA FoodData Central

- nutrient id `1278` — PUFA 20:5 n-3 (EPA), g per serving basis
- nutrient id `1272` — PUFA 22:6 n-3 (DHA), g per serving basis

Both ids map to `epa-dha` with a factor of 1000 (g to mg). The mapper
accumulates duplicate target keys instead of overwriting the first one.
If USDA provides only one component, the field is that component in mg;
missing components contribute zero.

### Open Food Facts

- `eicosapentaenoic-acid` (EPA), g
- `docosahexaenoic-acid` (DHA), g

Both entries map to `epa-dha` with a factor of 1000 and are accumulated,
for both the as-sold and as-prepared nutrition sets. `_offPresent` records
`epa-dha` when either component is present so Refresh from OFF behaves
like it does for other nutrients.

### Other nutrient paths

Nutrient IDs are generated from the built-in list, so the field is also
available automatically to the bulk food import/export, food templates,
Trace's food proposals, the MCP create-food tool and the native app's
shared web bundle. Existing foods are not backfilled; their values stay
as stored until the food is refreshed or imported again.

## Goals and statistics

The user chose one combined goal rather than separate EPA and DHA goals.
The goal is a normal minimum goal of **500 mg per day** for all seven
days. It is set in the deployed profile after the code is live, with a DB
backup first. The existing nutrition progress bar in the diary is capped
at eight goals, so this goal is shown on the Goals page and in the
Statistics trend, while the Diary nutrition summary shows the daily
`Omega-3 (EPA+DHA)` total.

The profile's stored `visibleNutriments` list is a snapshot and does not
contain the new id. After deployment, append `epa-dha` to it so the field
shows in the Food Editor and nutrition facts for this user even when a
stored visibility list is present.

## Tests

- The built-in definition is one mg nutrient distinct from total PUFA;
  no separate `epa` or `dha` fields exist.
- Label-scan prompt and Food Editor initial state include the field.
- The extracted USDA mapper converts 0.5 g EPA + 0.25 g DHA to 750 mg.
- The extracted OFF mapper converts the two tags to the same 750 mg and
  records presence; the prepared-values path also sums them.
- Focused tests and the Vite build run before committing/deploying.

## Follow-up (2026-12-28): ALA

The user then asked to count plant omega-3 as well. A second built-in nutrient
`ala` ("Omega-3 ALA", mg, `default: true`) was added. USDA maps the
ALA-specific nutrient 1404, falling back to generic 18:3 (1270) only when the
specific row is absent; Open Food Facts uses `alpha-linolenic-acid`. The
existing five catalog foods and today's items were backfilled from USDA SR
Legacy and FNDDS data. An ALA minimum goal of 1600 mg/day (NIH ODS adequate
intake for adult men) was added. The combined EPA+DHA goal remains unchanged.

## Non-goals

- ALA, total omega-3 or omega-6 in the initial EPA+DHA release (ALA was added in the follow-up above).
- Separate EPA and DHA fields or separate goals.
- Changing the existing polyunsaturated fat field.
- Backfilling existing catalog foods.
- Changing the eight-item diary goal-bar limit.
