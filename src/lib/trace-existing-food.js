import { normalizeName } from './usda-match.js';

/**
 * Find the local food a propose_food card should reuse instead of creating
 * another row. Match the exact normalized name and brand: a branded variant
 * must not silently become the unbranded food. When old duplicates already
 * exist, prefer the most used / most recently used one.
 */
export function findExistingFood(foods, proposal) {
  if (!Array.isArray(foods) || !proposal) return null;
  const name = normalizeName(proposal.name);
  if (!name) return null;
  const brand = normalizeName(proposal.brand || '');
  const matches = foods.filter((food) => food
    && !food.deleted_at
    && normalizeName(food.name) === name
    && normalizeName(food.brand || '') === brand);
  if (!matches.length) return null;
  return matches.sort((a, b) => {
    const uses = (Number(b.usage_count) || 0) - (Number(a.usage_count) || 0);
    if (uses) return uses;
    const recent = String(b.last_used_at || '').localeCompare(String(a.last_used_at || ''));
    if (recent) return recent;
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  })[0];
}
