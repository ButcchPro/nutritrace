/**
 * Pure validation/building of a Trace-proposed saved Meal or Recipe.
 *
 * The UI never writes the proposal itself: it renders the result of this
 * module on a review card and only calls saveMealProposal() after the user
 * taps Save. Keeping this module free of Svelte stores makes the recipe math
 * testable without a browser.
 */
import { Nutrition, NUTRIMENTS } from './nutrition.js';
import { MEAL_CATEGORIES } from './library-categories.js';
import { scaleFactor, unitToGrams, parseAltUnits } from './units.js';
import { scaleNutrition } from './usda-match.js';

export const MEAL_CATEGORY_NAMES = MEAL_CATEGORIES.map(c => c.name);

const NUTRIENT_IDS = new Set(NUTRIMENTS.map(n => n.id));
const MAX_INGREDIENTS = 50;
const CORE_NUTRIENTS = ['calories', 'proteins', 'carbohydrates', 'fat'];
const EXTENDED_NUTRIENTS = [
  'fiber', 'sugars', 'saturated-fat', 'sodium', 'cholesterol',
  'calcium', 'iron', 'potassium', 'vitamin-d',
];

export function mealNutritionCoverage(nutrition) {
  const positive = key => Number(nutrition?.[key]) > 0;
  const missingCore = CORE_NUTRIENTS.filter(key => !positive(key));
  const presentExtended = EXTENDED_NUTRIENTS.filter(positive);
  return {
    complete: missingCore.length === 0 && presentExtended.length >= 4,
    missingCore,
    missingExtended: EXTENDED_NUTRIENTS.filter(key => !presentExtended.includes(key)),
    presentExtended,
  };
}

function round4(value) {
  return Math.round(Number(value) * 10000) / 10000;
}

function positiveNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function cleanNutrition(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const clean = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!NUTRIENT_IDS.has(key)) continue;
    const n = Number(value);
    if (Number.isFinite(n) && n >= 0) clean[key] = round4(n);
  }
  return Number(clean.calories) > 0 ? clean : null;
}

function gramsForItem(item) {
  const qty = Number(item.quantity) > 0 ? Number(item.quantity) : 1;
  const portion = Number(item.portion) > 0 ? Number(item.portion) : 0;
  const rows = parseAltUnits(item.alt_units);
  const unit = String(item.unit || '').toLowerCase();
  const alt = Array.isArray(rows)
    ? rows.find(r => String(r?.abbr || '').toLowerCase() === unit) : null;
  const altGrams = Number(alt?.grams);
  if (Number.isFinite(altGrams) && altGrams > 0) return portion * qty * altGrams;
  const unitGrams = unitToGrams(unit);
  return unitGrams != null ? portion * qty * unitGrams : 0;
}

/**
 * Build a reviewable saved-Meal/Recipe proposal from a propose_meal tool call.
 * Returns { proposal } or { error }. `foods` is the local Foods library used to
 * resolve optional ingredient food_id references.
 */
export function prepareMealProposal(args = {}, foods = []) {
  const kind = args?.kind === 'recipe' ? 'recipe' : args?.kind === 'meal' ? 'meal' : '';
  if (!kind) return { error: 'kind must be "meal" or "recipe".' };
  const name = String(args?.name || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!name) return { error: 'name is required.' };
  const category = typeof args?.category === 'string' ? args.category.trim() : '';
  if (!MEAL_CATEGORY_NAMES.includes(category)) {
    return {
      error: 'category must be one exact saved-Meal/Recipe category: '
        + MEAL_CATEGORY_NAMES.join('; ') + '.',
    };
  }
  const notes = typeof args?.notes === 'string' ? args.notes.trim().slice(0, 1000) : '';
  const rawIngredients = Array.isArray(args?.ingredients) ? args.ingredients : [];
  if (rawIngredients.length === 0 || rawIngredients.length > MAX_INGREDIENTS) {
    return { error: `ingredients must contain between 1 and ${MAX_INGREDIENTS} entries.` };
  }

  let servings = 1;
  if (kind === 'recipe') {
    const raw = Number(args?.servings);
    if (!Number.isInteger(raw) || raw < 1) {
      return { error: 'servings must be a positive integer for a recipe. Ask the user how many servings the recipe makes.' };
    }
    servings = raw;
  }

  const byId = new Map();
  for (const food of Array.isArray(foods) ? foods : []) {
    if (food?.id != null) byId.set(String(food.id), food);
  }

  const items = [];
  for (let i = 0; i < rawIngredients.length; i++) {
    const raw = rawIngredients[i] && typeof rawIngredients[i] === 'object' ? rawIngredients[i] : {};
    const label = `Ingredient ${i + 1}`;
    let food = null;
    if (raw.food_id != null && raw.food_id !== '') {
      const fid = Number(raw.food_id);
      if (!Number.isFinite(fid)) return { error: `${label} has an invalid food_id.` };
      food = byId.get(String(fid));
      if (!food) {
        return { error: `${label} references local food id ${fid}, which is not in the current Foods library. Use search_foods to get a current id, or omit food_id and provide the ingredient's nutrition.` };
      }
    }

    const portion = positiveNumber(raw.portion) || positiveNumber(food?.portion) || 100;
    const unit = String(raw.unit || food?.unit || 'g').trim().toLowerCase().slice(0, 16) || 'g';
    const quantity = positiveNumber(raw.quantity) || 1;

    if (food) {
      const basePortion = positiveNumber(food.portion) || 100;
      const factor = scaleFactor(basePortion, food.unit || 'g', portion, unit, food);
      const nutrition = cleanNutrition(scaleNutrition(food.nutrition || {}, factor));
      if (!nutrition) {
        return { error: `${label} (${food.name}) has no positive calorie data in the Foods library.` };
      }
      items.push({ ...food, portion, unit, quantity, nutrition });
    } else {
      const ingredientName = String(raw.name || '').replace(/\s+/g, ' ').trim().slice(0, 100);
      if (!ingredientName) return { error: `${label} needs a name when food_id is omitted.` };
      const nutrition = cleanNutrition(raw.nutrition);
      if (!nutrition) {
        return { error: `${label} (${ingredientName}) needs nutrition.calories > 0 when food_id is omitted. Provide nutrition for the stated portion.` };
      }
      const item = { name: ingredientName, portion, unit, quantity, nutrition };
      if (typeof raw.brand === 'string' && raw.brand.trim()) item.brand = raw.brand.trim().slice(0, 80);
      if (typeof raw.notes === 'string' && raw.notes.trim()) item.notes = raw.notes.trim().slice(0, 200);
      items.push(item);
    }
  }

  const totals = Nutrition.sum(items.map(item => Nutrition.calculate(item)));
  if (!(Number(totals.calories) > 0)) {
    return { error: 'The ingredients provide no positive calories. Check the ingredient amounts and nutrition.' };
  }
  const coverage = mealNutritionCoverage(totals);
  if (!coverage.complete) {
    return {
      error: 'The Meal/Recipe nutrition profile is incomplete. '
        + (coverage.missingCore.length ? `Missing core values: ${coverage.missingCore.join(', ')}. ` : '')
        + `Only ${coverage.presentExtended.length} of 9 extended nutrients are positive (need at least 4). `
        + `Missing extended nutrients: ${coverage.missingExtended.join(', ')}. `
        + 'Add full nutrient estimates for every ingredient — not just calories and macros — '
        + 'or reference local Foods with complete profiles. Recipes without a full profile are not saved.',
    };
  }

  let totalWeight = positiveNumber(args?.total_weight_g) || 0;
  if (kind === 'recipe' && !(totalWeight > 0)) {
    totalWeight = items.reduce((sum, item) => sum + gramsForItem(item), 0);
  }
  if (kind === 'recipe' && !(totalWeight > 0)) totalWeight = 100;

  const recipe = kind === 'recipe';
  const nutrition = recipe ? scaleNutrition(totals, 1 / servings) : totals;
  const proposal = {
    kind,
    name,
    category,
    notes,
    items,
    nutrition,
    totals,
    servings: recipe ? servings : 1,
    portion: recipe ? round4(totalWeight / servings) : 100,
    unit: 'g',
    total_weight_g: recipe ? round4(totalWeight) : null,
  };
  return { proposal };
}

/** Convert a reviewed proposal into the shape NtApi.createMeal expects. */
export function mealProposalToApi(proposal) {
  return {
    name: proposal.name,
    notes: proposal.notes || null,
    category: proposal.category || null,
    items: proposal.items,
    nutrition: proposal.nutrition,
    is_recipe: proposal.kind === 'recipe',
    portion: proposal.portion,
    unit: proposal.unit,
    servings: proposal.servings,
    visibility: 'private',
  };
}
