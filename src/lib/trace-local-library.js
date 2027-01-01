// Local-first search helpers for Trace. The user's saved Foods, Meals and
// Recipes are checked before any external catalogue (OFF/USDA). Saved
// Meals/Recipes are returned as library candidates carrying `meal_id` so the
// assistant can log them with log_meal instead of treating them as Foods.
import { assessNutrition, nutritionSummary } from './nutrition-coverage.js';
import { foldText } from './search-text.js';

function _key(value) {
  return foldText(value).replace(/\s+/g, ' ').trim();
}

function _fallbackNutrition(items) {
  const total = {};
  for (const item of Array.isArray(items) ? items : []) {
    const rawQuantity = Number(item?.quantity);
    const factor = Number.isFinite(rawQuantity) && rawQuantity > 0 ? rawQuantity : 1;
    for (const [id, value] of Object.entries(item?.nutrition || {})) {
      if (id === '_derived') continue;
      const n = Number(value);
      if (!Number.isFinite(n)) continue;
      total[id] = (total[id] || 0) + n * factor;
    }
  }
  return total;
}

function _mealNutrition(meal) {
  const direct = meal?.nutrition;
  if (direct && typeof direct === 'object' && Object.keys(direct).length > 0) return direct;
  return _fallbackNutrition(meal?.items);
}

export function savedMealCandidate(meal, kind) {
  const nutrition = _mealNutrition(meal);
  const options = { requirePositive: true };
  const summary = nutritionSummary(nutrition, options);
  const coverage = assessNutrition(nutrition, options);
  const candidate = {
    source: kind,
    kind,
    meal_id: meal?.id,
    name: meal?.name || '',
    portion: meal?.portion ?? 100,
    unit: meal?.unit || 'g',
    calories: summary.calories,
    item_count: Array.isArray(meal?.items) ? meal.items.length : 0,
    nutrition_summary: summary,
    nutrition_coverage: coverage,
  };
  if (kind === 'recipe' && meal?.servings != null) candidate.servings = meal.servings;
  return candidate;
}

export function searchSavedMeals(query, meals, recipes) {
  const needle = _key(query);
  if (!needle) return [];
  const out = [];
  for (const [list, kind] of [[meals, 'meal'], [recipes, 'recipe']]) {
    let count = 0;
    for (const meal of Array.isArray(list) ? list : []) {
      if (!meal || meal.id == null) continue;
      if (!_key(meal.name).includes(needle)) continue;
      out.push(savedMealCandidate(meal, kind));
      if (++count >= 5) break;
    }
  }
  return out;
}

export function mergeLocalCandidates(foodCandidates, savedCandidates, query) {
  const needle = _key(query);
  const typeOrder = { local: 0, meal: 1, recipe: 2 };
  return [...(foodCandidates || []), ...(savedCandidates || [])]
    .sort((a, b) => {
      const ae = _key(a?.name) === needle ? 0 : 1;
      const be = _key(b?.name) === needle ? 0 : 1;
      return ae - be || (typeOrder[a?.source] ?? 9) - (typeOrder[b?.source] ?? 9);
    })
    .slice(0, 10);
}
