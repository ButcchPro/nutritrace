import { scaleNutrition } from './usda-match.js';

/** Mass/volume foods use a 100 g / 100 ml basis. Everything else is one portion. */
export const MASS_VOLUME_UNITS = new Set(['g', 'ml']);

/**
 * Normalize a food row before it is saved to the Foods library.
 *
 * - gram/ml foods are stored per 100 g / 100 ml;
 * - every other unit is stored as one portion;
 * - nutrition is scaled with the same basis so the food's values do not
 *   change when the basis changes.
 *
 * A caller that wants a real portion must use a non-g/ml unit (for example
 * "serving", "slice" or "piece") with portion 1.
 */
export function normalizeFoodBasis(food) {
  if (!food) return food;
  const unit = String(food.unit || 'g').trim().toLowerCase() || 'g';
  const portion = Number(food.portion);
  const out = { ...food, unit };

  if (MASS_VOLUME_UNITS.has(unit)) {
    if (!Number.isFinite(portion) || portion <= 0) {
      out.portion = 100;
      return out;
    }
    if (portion !== 100) {
      out.nutrition = scaleNutrition(food.nutrition || {}, 100 / portion);
      out.portion = 100;
    }
    return out;
  }

  if (!Number.isFinite(portion) || portion <= 0) {
    out.portion = 1;
    return out;
  }
  if (portion !== 1) {
    out.nutrition = scaleNutrition(food.nutrition || {}, 1 / portion);
    out.portion = 1;
  }
  return out;
}
