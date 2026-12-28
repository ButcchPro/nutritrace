// Guards for Trace's food-creation cards. A supplement/supplement-like product
// can mention EPA/DHA or ALA in its name or notes while the model forgets to
// put the actual amounts in the nutrition object (seen with a fish-oil card).
// The app does not parse names or notes for nutrients, so the card must carry
// the numeric fields before it is allowed to reach the user.

const OMEGA_LONG_CHAIN = /\bEPA\b|\bDHA\b|эйкозапентаен|докозагексаен/i;
const OMEGA_ALA = /\bALA\b|альфа[\s-]*линолен/i;

/**
 * Return the omega nutrient ids that are mentioned in the product text but
 * missing (or non-positive) in nutrition. An empty array means the card is
 * safe to show.
 *
 * @param {{ name?: string, brand?: string, notes?: string, nutrition?: object|null }} card
 * @returns {string[]} e.g. ['epa-dha'] or ['ala']
 */
export function missingOmegaFields({ name = '', brand = '', notes = '', nutrition = null } = {}) {
  const text = [name, brand, notes].filter(Boolean).join(' ');
  if (!text) return [];

  const missing = [];
  if (OMEGA_LONG_CHAIN.test(text) && !(Number(nutrition?.['epa-dha']) > 0)) {
    missing.push('epa-dha');
  }
  if (OMEGA_ALA.test(text) && !(Number(nutrition?.ala) > 0)) {
    missing.push('ala');
  }
  return missing;
}
