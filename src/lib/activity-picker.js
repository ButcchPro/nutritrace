// Activity compendium helpers — search + category grouping + MET-based
// kcal auto-calc. Issue #77.
//
// The compendium ships as a small JSON file (`activity-compendium.json`),
// a curated ~130-entry subset of the 2024 Adult Compendium (Ainsworth
// et al.). Freeform activity names still work when no compendium entry
// matches; the picker is purely additive to the existing manual form.

import compendium from './activity-compendium.json';
import { foldText } from './search-text.js';
import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';

/** All compendium activities as a flat array of { id, category, name, met }. */
export const ACTIVITIES = compendium.activities;

// Built-in activities and categories are localized for display only. The
// canonical English `name` / `category` stays in the compendium, in stored
// activity_log rows, and in API payloads so MET math, grouping, IDs and
// comparison logic never depend on the current locale. Translations live
// under `ui_activity_catalog` and are keyed by the stable compendium id
// (dots escaped, because "." is the svelte-i18n path separator) and by the
// canonical category name.
const I18N_PREFIX = 'ui_activity_catalog';

const BY_ID = new Map();
const BY_NAME = new Map();
for (const a of ACTIVITIES) {
  BY_ID.set(a.id, a);
  BY_NAME.set(foldText(a.name).trim(), a);
}

/** Compendium entry for a stored name, or null for a freeform name. */
export function findByName(name) {
  if (!name) return null;
  return BY_NAME.get(foldText(name).trim()) || null;
}

function resolveActivity(activityOrId) {
  if (!activityOrId) return null;
  if (typeof activityOrId === 'string') {
    return BY_ID.get(activityOrId) || findByName(activityOrId);
  }
  if (activityOrId.id && BY_ID.has(activityOrId.id)) return BY_ID.get(activityOrId.id);
  return activityOrId.name ? findByName(activityOrId.name) : null;
}

/** i18n key for a compendium activity (by id, entry, or canonical name).
 *  Returns null for custom/freeform names. */
export function activityI18nKey(activityOrId) {
  const a = resolveActivity(activityOrId);
  if (!a) return null;
  return `${I18N_PREFIX}.activities.${a.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

/** i18n key for a built-in category. Unknown categories return null. */
export function categoryI18nKey(category) {
  if (!CATEGORY_SET.has(category)) return null;
  return `${I18N_PREFIX}.categories.${category.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`;
}

function translateKey(t, key, fallback) {
  const translate = typeof t === 'function' ? t : get(_);
  const value = translate(key);
  return typeof value === 'string' && value && value !== key ? value : fallback;
}

/** Localized display name for a built-in activity, a stored activity row, or
 *  a stored name string. Freeform/custom names are returned unchanged.
 *  Pass the reactive `$_` translator from Svelte to follow locale changes. */
export function activityDisplayName(activityOrName, t) {
  const fallback = typeof activityOrName === 'string'
    ? activityOrName
    : (activityOrName?.name ?? '');
  const key = activityI18nKey(activityOrName);
  if (!key) return fallback;
  return translateKey(t, key, fallback);
}

/** Localized display label for a built-in category; unknown values pass
 *  through unchanged. Pass `$_` from Svelte for reactive output. */
export function categoryDisplayName(category, t) {
  const key = categoryI18nKey(category);
  if (!key) return category;
  return translateKey(t, key, category);
}

/** Compendium categories in the order they should appear in the picker.
 *  Ordering prioritizes the exercise-shaped categories over daily-life
 *  ones (Home / Occupation) so a user looking for "workout" sees those
 *  first. */
export const CATEGORY_ORDER = [
  'Running',
  'Bicycling',
  'Walking',
  'Water',
  'Winter',
  'Sports',
  'Conditioning',
  'Dancing',
  'Home',
  'Occupation',
];
const CATEGORY_SET = new Set(CATEGORY_ORDER);

/** Icon per category — Material Symbols names. Used by the browse sheet
 *  and the row-level source pill on picked entries. */
export const CATEGORY_ICONS = {
  Running:      'directions_run',
  Bicycling:    'directions_bike',
  Walking:      'directions_walk',
  Water:        'pool',
  Winter:       'ac_unit',
  Sports:       'sports_soccer',
  Conditioning: 'fitness_center',
  Dancing:      'nightlife',
  Home:         'home',
  Occupation:   'work',
};

/** Group all compendium entries by category, in CATEGORY_ORDER.
 *  Returns [{ category, icon, items: [...] }, ...]. */
export function groupedByCategory() {
  const bucket = new Map();
  for (const a of ACTIVITIES) {
    if (!bucket.has(a.category)) bucket.set(a.category, []);
    bucket.get(a.category).push(a);
  }
  return CATEGORY_ORDER
    .filter(c => bucket.has(c))
    .map(category => ({
      category,
      icon: CATEGORY_ICONS[category] || 'directions_run',
      items: bucket.get(category),
    }));
}

/** Fuzzy-search compendium by activity name (and category as a fallback).
 *  Case-insensitive substring match, ranked by (name-startsWith → name-contains
 *  → category-contains). Every entry is matched by both its canonical English
 *  name/category and its localized display name/category, so typing in either
 *  language finds it; results are always the canonical compendium entries.
 *  Caller can slice(0, N) for typeahead brevity. Pass `$_` from Svelte so
 *  results refresh when the locale changes. */
export function search(query, t) {
  const q = foldText(query).trim();
  if (!q) return [];
  const startsWith = [];
  const nameHit = [];
  const catHit = [];
  for (const a of ACTIVITIES) {
    const names = [foldText(a.name), foldText(activityDisplayName(a, t))];
    const cats = [foldText(a.category), foldText(categoryDisplayName(a.category, t))];
    if (names.some(n => n.startsWith(q))) startsWith.push(a);
    else if (names.some(n => n.includes(q))) nameHit.push(a);
    else if (cats.some(c => c.includes(q))) catHit.push(a);
  }
  return [...startsWith, ...nameHit, ...catHit];
}

/** Deterministic kcal from MET × body weight × duration (per hour).
 *  Returns null when any input is missing/invalid so callers can gracefully
 *  fall back to manual entry. */
export function metKcal({ met, weightKg, durationMin }) {
  const m = Number(met);
  const w = Number(weightKg);
  const d = Number(durationMin);
  if (!Number.isFinite(m) || m <= 0) return null;
  if (!Number.isFinite(w) || w <= 0) return null;
  if (!Number.isFinite(d) || d <= 0) return null;
  return Math.round(m * w * (d / 60));
}

/** Look up a single compendium entry by id. Returns null if not found. */
export function findById(id) {
  if (!id) return null;
  return ACTIVITIES.find(a => a.id === id) || null;
}
