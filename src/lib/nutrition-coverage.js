// Nutrition-profile completeness for Trace's food lookups.
//
// A row is "complete" when it has the four core values and enough of the
// extended profile to be useful for logging. Presence matters: an OFF mapper
// zero-fills missing fields, and those zeros must not make a sparse product
// look complete.

export const NUTRITION_CORE_IDS = ['calories', 'proteins', 'carbohydrates', 'fat'];
export const NUTRITION_EXTENDED_IDS = [
  'fiber', 'sugars', 'saturated-fat', 'sodium', 'cholesterol',
  'calcium', 'iron', 'potassium', 'vitamin-d',
];
export const NUTRITION_EXTENDED_REQUIRED = 4;
export const NUTRITION_PROFILE_IDS = [...NUTRITION_CORE_IDS, ...NUTRITION_EXTENDED_IDS];
export const NUTRITION_PROFILE_SIZE = NUTRITION_PROFILE_IDS.length;

function _finite(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Nutrient ids from the tracked profile that are actually present.
 * - `present` (optional): an explicit list, e.g. OFF's `_offPresent`; only
 *   those ids count when supplied.
 * - `requirePositive`: for local rows without presence metadata, treat only
 *   non-zero values as present (OFF-imported rows may carry zero-filled gaps).
 */
export function presentNutrientIds(nutrition, { present = null, requirePositive = false } = {}) {
  if (!nutrition || typeof nutrition !== 'object') return [];
  const allowed = Array.isArray(present) ? new Set(present) : null;
  if (allowed && !allowed.size) return [];
  return NUTRITION_PROFILE_IDS.filter(id => {
    if (allowed && !allowed.has(id)) return false;
    const n = _finite(nutrition[id]);
    if (n == null) return false;
    return requirePositive ? n > 0 : true;
  });
}

/** Per-portion core values for showing a candidate; missing fields are null. */
export function nutritionSummary(nutrition, { present = null, requirePositive = false } = {}) {
  const ids = new Set(presentNutrientIds(nutrition, { present, requirePositive }));
  const out = {};
  for (const id of NUTRITION_CORE_IDS) {
    out[id] = ids.has(id) ? _finite(nutrition?.[id]) : null;
  }
  return out;
}

/** `level`: empty | sparse | partial | complete (core + >=4 extended). */
export function assessNutrition(nutrition, options = {}) {
  const ids = new Set(presentNutrientIds(nutrition, options));
  const missingCore = NUTRITION_CORE_IDS.filter(id => !ids.has(id));
  const missingExtended = NUTRITION_EXTENDED_IDS.filter(id => !ids.has(id));
  let level = 'complete';
  if (!ids.size) level = 'empty';
  else if (missingCore.length) level = 'sparse';
  else if (NUTRITION_EXTENDED_IDS.length - missingExtended.length < NUTRITION_EXTENDED_REQUIRED) level = 'partial';
  return {
    level,
    usable: level === 'complete',
    core_complete: missingCore.length === 0,
    missing_core: missingCore,
    extended_present: NUTRITION_EXTENDED_IDS.length - missingExtended.length,
    extended_required: NUTRITION_EXTENDED_REQUIRED,
    missing_extended: missingExtended,
    present_total: ids.size,
    profile_size: NUTRITION_PROFILE_SIZE,
  };
}
