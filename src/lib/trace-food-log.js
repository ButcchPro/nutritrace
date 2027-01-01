// Trace's log_food search/logging path. Queries local, OFF and (when
// enabled) USDA, then logs the chosen food with full nutrition.
import { NtApi, API, USDA } from './api.js';
import { usdaEnabled, usdaApiKey } from '../stores/settings.js';
import { addDiaryItem } from '../stores/diary.js';
import { needsFullLookup, offNutritionStatus } from './off-nutrition.js';
import { assessNutrition, nutritionSummary } from './nutrition-coverage.js';
import { findSingleExactMatch, isConfidentNameMatch, mergeCandidates, normalizeName, scaleNutrition } from './usda-match.js';
import { scaleFactor } from './units.js';
import { FOOD_CATEGORIES } from './library-categories.js';
import { mergeLocalCandidates, searchSavedMeals } from './trace-local-library.js';

const FOOD_CATEGORY_NAMES = FOOD_CATEGORIES.map(c => c.name);
const FOOD_CATEGORY_LIST = FOOD_CATEGORY_NAMES.join('; ');

function cleanFoodCategory(value) {
  const category = typeof value === 'string' ? value.trim() : '';
  return FOOD_CATEGORY_NAMES.includes(category) ? category : '';
}

function usdaKeyForUser() {
  try {
    if (!usdaEnabled.get()) return '';
    return String(usdaApiKey.get() || '').trim();
  } catch { return ''; }
}

function fdcIdOf(food) {
  if (food && food._fdcId != null) return String(food._fdcId);
  const m = /^fdcId_(\d+)$/.exec(String(food?.barcode || ''));
  return m ? m[1] : null;
}

function nutritionOptions(source, food) {
  if (source === 'off') {
    const remembered = food?.barcode ? API.offNutritionInfo(food.barcode) : null;
    const present = Array.isArray(food?._offPresent) ? food._offPresent : remembered?.present;
    if (Array.isArray(present)) return { present };
    return { requirePositive: true };
  }
  if (source === 'local') return { requirePositive: true };
  return {};
}

function candidateOf(source, food) {
  const coverageOptions = nutritionOptions(source, food);
  const summaryOptions = source === 'off' ? coverageOptions : {};
  const summary = nutritionSummary(food?.nutrition, summaryOptions);
  const coverage = assessNutrition(food?.nutrition, coverageOptions);
  const c = {
    source,
    name: food.name || '',
    brand: food.brand || '',
    portion: food.portion ?? 100,
    unit: food.unit || 'g',
    calories: summary.calories,
    nutrition_summary: summary,
    nutrition_coverage: coverage,
  };
  if (source === 'local' && food.id != null) c.food_id = food.id;
  if (source === 'off' && food.barcode) c.barcode = food.barcode;
  if (source === 'usda') {
    c.fdc_id = fdcIdOf(food);
    c.data_type = food.dataType || 'unknown';
  }
  return c;
}

function localLibraryResult(localHits, savedMatches, query, searchOnly) {
  return {
    candidates: mergeLocalCandidates(
      localHits.map(f => candidateOf('local', f)),
      savedMatches,
      query,
    ),
    local_first: true,
    searched_local: ['foods', 'meals', 'recipes'],
    hint: searchOnly
      ? 'Local library matches came first from Foods, Meals and Recipes; external sources were not searched while local matches exist. Foods carry source "local" and food_id. Saved Meals/Recipes carry source "meal" or "recipe", kind and meal_id. Inspect nutrition_coverage before presenting or logging; do not treat an incomplete profile as final. For the user\'s chosen saved Meal/Recipe, call log_meal with meal_id and the diary meal; for a local Food, call log_food with source "local" and food_id. Only if the user rejects these local matches or explicitly asks for external data, call search_foods again with source "off" or "usda".'
      : 'Local library matches were found first in Foods, Meals and Recipes; nothing was logged yet and external sources were not searched. Inspect nutrition_coverage and ask the user to choose when there are several matches. For a chosen local Food, call log_food again with source "local" and its food_id. For a chosen saved Meal or Recipe, call log_meal with its meal_id and the chosen diary meal; never pass a meal_id to log_food. Local matches are not replaced automatically by external foods.',
  };
}

function scaledItem(food, ctx) {
  const origPortion = Number(food.portion) > 0 ? Number(food.portion) : 100;
  const origUnit = food.unit || 'g';
  const portion = ctx.portionOverride ?? origPortion;
  const unit = ctx.unitOverride ?? origUnit;
  const factor = scaleFactor(origPortion, origUnit, portion, unit, food);
  const item = {
    ...food,
    name: ctx.diaryName || food.name,
    portion,
    unit,
    quantity: ctx.quantity,
    nutrition: scaleNutrition(food.nutrition, factor),
  };
  // Keep the library name available for live image resolution when the diary
  // snapshot uses a localized display name.
  if (ctx.diaryName && food.name && ctx.diaryName !== food.name) item.source_name = food.name;
  return item;
}

function kcalOfItem(item) {
  return Math.round((Number(item.nutrition?.calories) || 0) * (Number(item.quantity) || 1));
}

/**
 * A newly found OFF/USDA food needs the user's explicit choice before it is
 * either saved to Foods or logged as a diary-only snapshot. Local foods are
 * already in the library and never need this question.
 */
function catalogChoice(food, source, ctx) {
  if (typeof ctx.saveToCatalog === 'boolean') return null;
  return {
    needs_catalog_choice: true,
    ...candidateOf(source, food),
    message: `"${food.name || 'This food'}" is not in the Foods library yet. Ask the user: save it to Foods or log it to the diary only? Ask together with any portion or candidate confirmation. Nothing has been logged. Do not choose for the user. After the answer, call log_food again with save_to_catalog: true (Foods) or false (diary only), keeping the same food/source identifier, portion, meal and diary_name. If saving to Foods, also pass category as one exact name from: ${FOOD_CATEGORY_LIST}.`,
  };
}

/** Remove library ids from a food snapshot that must not point at a new row. */
function oneOffFood(food) {
  const { id, server_id, ...rest } = food || {};
  return rest;
}

/**
 * Load detailed USDA candidates for a food whose first source was incomplete.
 * Search hits can be partial, so the detail endpoint is used before judging
 * coverage. Only a single confident candidate is marked preferred; multiple
 * candidates stay a question for the user.
 */
async function loadUsdaFallback(query, usdaKey, existingHits = null) {
  const q = String(query || '').trim();
  if (!q || !usdaKey) return { candidates: [], preferred: null, searched: false };
  let hits = Array.isArray(existingHits) ? existingHits : [];
  if (!hits.length) {
    try { hits = await USDA.searchByName(q, 1, usdaKey); } catch { hits = []; }
  }
  const confident = (Array.isArray(hits) ? hits : []).filter(hit => hit && isConfidentNameMatch(q, hit.name));
  if (!confident.length) return { candidates: [], preferred: null, searched: true };
  const detailed = [];
  for (const hit of confident.slice(0, 2)) {
    const id = fdcIdOf(hit);
    let food = hit;
    if (id) {
      const full = await USDA.getByFdcId(id, usdaKey).catch(() => null);
      if (full) food = full;
    }
    detailed.push(food);
  }
  const candidates = detailed.map(food => candidateOf('usda', food));
  let preferred = null;
  if (confident.length === 1 && detailed.length === 1 && detailed[0]?._detail === true
      && candidates[0].nutrition_coverage.level === 'complete') {
    preferred = { ...candidates[0], preferred: true };
    candidates[0] = preferred;
  }
  return { candidates, preferred, searched: true };
}

function missingProfileText(coverage) {
  const parts = [];
  if (coverage.missing_core?.length) parts.push(`missing core: ${coverage.missing_core.join(', ')}`);
  if (coverage.level === 'partial') parts.push(`only ${coverage.extended_present}/${coverage.extended_required} extended nutrients`);
  if (coverage.level === 'empty') parts.push('no tracked nutrients');
  return parts.join('; ') || 'nutrition data is insufficient';
}

function nutritionWarning(source, candidate) {
  return `Insufficient nutrition data from ${source} for "${candidate.name}": `
    + `${candidate.nutrition_coverage.level} (${missingProfileText(candidate.nutrition_coverage)}).`;
}

async function nutritionGate(source, food, ctx) {
  const coverage = assessNutrition(food?.nutrition, nutritionOptions(source, food));
  if (coverage.level === 'complete' || ctx.acceptIncomplete) return { coverage, blocked: null };
  const candidate = candidateOf(source, food);
  let fallback = { candidates: [], preferred: null };
  if (source === 'off' && ctx.usdaKey) {
    fallback = await loadUsdaFallback(ctx.query || food?.name, ctx.usdaKey, ctx.usdaHits);
  }
  const fallbackFields = fallback.candidates.length
    ? { usda_fallback: fallback.candidates, ...(fallback.preferred ? { preferred: fallback.preferred } : {}) }
    : {};
  const next = fallback.preferred
    ? ' A single confident, more complete USDA fallback is available in preferred; use it if it matches the food.'
    : fallback.candidates.length
      ? ' USDA fallback candidates are available in usda_fallback; compare their nutrition_coverage and ask the user if needed.'
      : source === 'local'
        ? ' Local foods and recipes are not replaced automatically; tell the user the profile is incomplete and ask whether to use it anyway or fill in the missing values.'
        : source === 'off' && !ctx.usdaKey
          ? ' USDA is not enabled; tell the user the profile is incomplete and ask whether to use it anyway.'
          : source === 'usda'
            ? ' USDA is the final source; tell the user the profile is still incomplete and ask whether to use it anyway.'
            : ' No confident USDA fallback was found for this query; tell the user the profile is incomplete and ask whether to use it anyway. If the food name is not English, you may search USDA again with a concise English generic name.';
  return {
    coverage,
    blocked: {
      needs_nutrition_confirmation: true,
      candidate,
      ...fallbackFields,
      message: `Nothing was logged. ${nutritionWarning(source, candidate)}${next}`
        + ' To log this food after the user explicitly agrees, call log_food again with the same food/source identifier and accept_incomplete: true.',
    },
  };
}

async function logLocal(food, ctx) {
  const gate = await nutritionGate('local', food, ctx);
  if (gate.blocked) return gate.blocked;
  const item = scaledItem(food, ctx);
  await addDiaryItem(item, ctx.mealIdx, ctx.date);
  return {
    ok: true, date: ctx.date, meal: ctx.mealIdx, meal_name: ctx.mealName,
    food_name: item.name || food.name, portion: item.portion, unit: item.unit,
    quantity: ctx.quantity, kcal: kcalOfItem(item), source: 'local',
    in_foods_library: true,
    nutrition_coverage: gate.coverage,
  };
}

async function logOff(hit, ctx) {
  let chosen = hit;
  let info = API.offNutritionInfo(chosen.barcode);
  if (needsFullLookup(info)) {
    const full = await API.fetchProductByCode(chosen.barcode).catch(() => null);
    info = API.offNutritionInfo(chosen.barcode);
    if (full && offNutritionStatus(full, info) === 'ok') chosen = { ...chosen, ...full };
  }
  const status = offNutritionStatus(chosen, info);
  if (status !== 'ok') {
    const preparedOnly = status === 'prepared' || status === 'implausible';
    return {
      no_nutrition: true,
      food_name: chosen.name,
      as_prepared_only: preparedOnly,
      message: `Open Food Facts has no "as sold" nutrition values for "${chosen.name}"`
        + (preparedOnly ? ', only "as prepared" ones (for example made up with milk or water), which may not match what the user weighs.' : '.')
        + ' Nothing was logged. Tell the user, and suggest adding it under Foods, where they can enter the values from the label'
        + (preparedOnly ? ' or choose to use the "as prepared" ones.' : '.'),
    };
  }
  const gate = await nutritionGate('off', chosen, ctx);
  if (gate.blocked) return gate.blocked;
  const local = ctx.localFoods || [];
  const existing = local.find(f => f.barcode && chosen.barcode && f.barcode === chosen.barcode);
  if (!existing) {
    const choice = catalogChoice(chosen, 'off', ctx);
    if (choice) return choice;
  }
  let saved = existing;
  if (!saved) {
    if (ctx.saveToCatalog) {
      if (!ctx.category) {
        return { error: `Category is required when saving a new food to Foods. Pass category as one exact name from: ${FOOD_CATEGORY_LIST}.` };
      }
      saved = await NtApi.createFood({ ...chosen, category: ctx.category, created_at: new Date().toISOString() });
    } else {
      saved = oneOffFood(chosen);
    }
  }
  const item = scaledItem(saved, ctx);
  await addDiaryItem(item, ctx.mealIdx, ctx.date);
  return {
    ok: true, date: ctx.date, meal: ctx.mealIdx, meal_name: ctx.mealName,
    food_name: item.name || saved.name, portion: item.portion, unit: item.unit,
    quantity: ctx.quantity, kcal: kcalOfItem(item),
    source: 'off', in_foods_library: !!existing || ctx.saveToCatalog === true,
    nutrition_coverage: gate.coverage,
  };
}

async function logUsda(hit, ctx) {
  const id = fdcIdOf(hit);
  let food = hit;
  if (id && !hit._detail) {
    const full = await USDA.getByFdcId(id, ctx.usdaKey);
    if (!full) return { error: `USDA product ${id} (${hit.name}) could not be loaded. Nothing was logged.` };
    food = full;
  }
  const gate = await nutritionGate('usda', food, ctx);
  if (gate.blocked) return gate.blocked;
  let local = ctx.localFoods || [];
  if (!local.length) { try { local = await NtApi.getFoods(); } catch {} }
  const existing = local.find(f => f.barcode && food.barcode && f.barcode === food.barcode);
  if (!existing) {
    const choice = catalogChoice(food, 'usda', ctx);
    if (choice) return choice;
  }
  let saved = existing;
  if (!saved) {
    if (ctx.saveToCatalog) {
      if (!ctx.category) {
        return { error: `Category is required when saving a new food to Foods. Pass category as one exact name from: ${FOOD_CATEGORY_LIST}.` };
      }
      saved = await NtApi.createFood({ ...food, category: ctx.category, created_at: new Date().toISOString() });
    } else {
      saved = oneOffFood(food);
    }
  }
  const item = scaledItem(saved, ctx);
  await addDiaryItem(item, ctx.mealIdx, ctx.date);
  return {
    ok: true, date: ctx.date, meal: ctx.mealIdx, meal_name: ctx.mealName,
    food_name: item.name || saved.name, portion: item.portion, unit: item.unit,
    quantity: ctx.quantity, kcal: kcalOfItem(item),
    source: 'usda', fdc_id: id || null, data_type: food.dataType || null,
    in_foods_library: !!existing || ctx.saveToCatalog === true,
    nutrition_coverage: gate.coverage,
  };
}

export async function logFoodTool({ query, mealIdx, mealName, quantity, portionOverride, unitOverride, date, source, fdcId, foodId, barcode, searchOnly = false, saveToCatalog = null, diaryName = '', category = '', acceptIncomplete = false }) {
  const foodQuery = String(query || '').trim();
  if (!foodQuery) return { error: 'food name is required.' };
  const cleanDiaryName = String(diaryName || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const ctx = {
    mealIdx, mealName, quantity, portionOverride, unitOverride, date,
    saveToCatalog: typeof saveToCatalog === 'boolean' ? saveToCatalog : null,
    diaryName: cleanDiaryName,
    category: cleanFoodCategory(category),
    acceptIncomplete: acceptIncomplete === true,
    query: foodQuery,
    usdaHits: [],
  };
  const usdaKey = usdaKeyForUser();
  ctx.usdaKey = usdaKey;
  let localFoods = [];
  try { localFoods = (await NtApi.getFoods()) || []; } catch {}
  ctx.localFoods = localFoods;
  const wanted = ['local', 'off', 'usda'].includes(source) ? source : null;
  const fdc = fdcId != null && String(fdcId).trim() ? String(fdcId).trim().replace(/^fdcId_/, '') : '';

  if (fdc) {
    if (!usdaKey) return { error: 'USDA FoodData Central is not enabled or has no API key. Enable Settings → Food Sources → USDA and add the free key first.' };
    const food = await USDA.getByFdcId(fdc, usdaKey).catch(() => null);
    if (!food) return { error: `USDA product ${fdc} could not be loaded. Please search again.` };
    if (searchOnly) return { match: candidateOf('usda', food) };
    return await logUsda(food, ctx);
  }
  if (foodId != null) {
    const hit = localFoods.find(f => String(f.id) === String(foodId));
    if (!hit) return { error: `Local food ${foodId} was not found.` };
    if (searchOnly) return { match: candidateOf('local', hit) };
    try { return await logLocal(hit, ctx); }
    catch (e) { return { error: 'Failed to log food: ' + (e?.message || String(e)) }; }
  }
  if (barcode) {
    const code = String(barcode).trim();
    const localHit = localFoods.find(f => f.barcode && String(f.barcode) === code);
    if (localHit) {
      if (searchOnly) return { match: candidateOf('local', localHit) };
      try { return await logLocal(localHit, ctx); }
      catch (e) { return { error: 'Failed to log food: ' + (e?.message || String(e)) }; }
    }
    if (wanted === 'local') return { error: `No local food with barcode ${code}.` };
    try {
      const food = await API.fetchProductByCode(code);
      if (!food) return { error: `Open Food Facts product ${code} could not be loaded.` };
      if (searchOnly) return { match: candidateOf('off', food) };
      return await logOff(food, ctx);
    } catch (e) {
      return { error: 'Failed to log food: ' + (e?.message || String(e)) };
    }
  }
  if (wanted === 'usda' && !usdaKey) {
    return { error: 'USDA FoodData Central is not enabled or has no API key. Enable Settings → Food Sources → USDA and add the free key first.' };
  }

  const qNorm = normalizeName(foodQuery);
  const searchLocal = !wanted || wanted === 'local';
  let searchOff = !wanted || wanted === 'off';
  let searchUsda = (!wanted || wanted === 'usda') && !!usdaKey;
  const localHits = searchLocal ? localFoods.filter(f => normalizeName(f.name).includes(qNorm)) : [];
  let localMeals = [];
  let localRecipes = [];
  if (searchLocal) {
    try {
      const [meals, recipes] = await Promise.all([
        typeof NtApi.getMeals === 'function' ? NtApi.getMeals().catch(() => []) : [],
        typeof NtApi.getRecipes === 'function' ? NtApi.getRecipes().catch(() => []) : [],
      ]);
      localMeals = Array.isArray(meals) ? meals : [];
      localRecipes = Array.isArray(recipes) ? recipes : [];
    } catch {}
  }
  const savedMatches = searchLocal ? searchSavedMeals(foodQuery, localMeals, localRecipes) : [];
  if (searchLocal && (savedMatches.length > 0 || localHits.length > 0)) {
    // A single exact local Food can be auto-logged / returned as {match} below
    // without touching external sources. Any ambiguity, or any saved
    // Meal/Recipe match, returns local candidates first and stops here.
    const onlyExactLocalFood = savedMatches.length === 0
      && localHits.length === 1
      && normalizeName(localHits[0].name) === qNorm;
    if (!onlyExactLocalFood) {
      return localLibraryResult(localHits, savedMatches, foodQuery, searchOnly);
    }
    searchOff = false;
    searchUsda = false;
  }
  let offHits = [];
  let usdaHits = [];
  const jobs = [];
  if (searchOff) jobs.push(API.searchByName(foodQuery, 1).then(r => { offHits = Array.isArray(r) ? r : []; }).catch(() => {}));
  if (searchUsda) jobs.push(USDA.searchByName(foodQuery, 1, usdaKey).then(r => { usdaHits = Array.isArray(r) ? r : []; }).catch(() => {}));
  await Promise.all(jobs);
  ctx.usdaHits = usdaHits;

  const exact = findSingleExactMatch(foodQuery, { local: localHits, off: offHits, usda: usdaHits });
  if (exact) {
    let exactItem = exact.item;
    if (searchOnly && exact.source === 'usda' && !exactItem._detail) {
      const id = fdcIdOf(exactItem);
      if (id && usdaKey) {
        const full = await USDA.getByFdcId(id, usdaKey).catch(() => null);
        if (full) exactItem = full;
      }
    }
    if (searchOnly) {
      const match = candidateOf(exact.source, exactItem);
      if (match.nutrition_coverage.level === 'complete') return { match };
      let fallback = { candidates: [], preferred: null };
      if (exact.source === 'off' && usdaKey) {
        fallback = await loadUsdaFallback(foodQuery, usdaKey, usdaHits);
      }
      const fallbackFields = fallback.candidates.length
        ? { usda_fallback: fallback.candidates, ...(fallback.preferred ? { preferred: fallback.preferred } : {}) }
        : {};
      return {
        match,
        ...fallbackFields,
        nutrition_warning: nutritionWarning(exact.source, match)
          + (fallback.preferred
            ? ' A single confident, more complete USDA fallback is available in preferred; use it for the plan if it matches the food.'
            : fallback.candidates.length
              ? ' Compare usda_fallback candidates and ask the user if needed.'
              : exact.source === 'local'
                ? ' Local foods and recipes are not replaced automatically; tell the user the profile is incomplete.'
                : ' Tell the user the profile is incomplete before using it.'),
        hint: 'Inspect nutrition_coverage before planning or logging this food. Do not treat an incomplete match as final.',
      };
    }
    try {
      if (exact.source === 'local') return await logLocal(exactItem, ctx);
      if (exact.source === 'off') return await logOff(exactItem, ctx);
      return await logUsda(exactItem, ctx);
    } catch (e) {
      return { error: 'Failed to log food: ' + (e?.message || String(e)) };
    }
  }

  const sources = {
    local: searchLocal ? localHits.map(f => candidateOf('local', f)) : [],
    off: searchOff ? offHits.map(f => candidateOf('off', f)) : [],
    usda: searchUsda ? usdaHits.map(f => candidateOf('usda', f)) : [],
  };
  let candidates = mergeCandidates(sources, foodQuery);
  if (candidates.length) {
    let preferred = null;
    const hasUsable = candidates.some(c => c.nutrition_coverage?.level === 'complete');
    const hasIncompleteOff = candidates.some(c => c.source === 'off' && c.nutrition_coverage?.level !== 'complete');
    const hasUsdaCandidate = candidates.some(c => c.source === 'usda');
    if (!hasUsable && usdaKey && (hasIncompleteOff || hasUsdaCandidate)) {
      const fallback = await loadUsdaFallback(foodQuery, usdaKey, usdaHits);
      if (fallback.candidates.length) {
        const fallbackIds = new Set(fallback.candidates.map(c => String(c.fdc_id || '')));
        const kept = candidates.filter(c => !(c.source === 'usda' && fallbackIds.has(String(c.fdc_id || ''))));
        candidates = [...fallback.candidates, ...kept];
        preferred = fallback.preferred;
      }
    }
    return {
      candidates,
      ...(preferred ? { preferred } : {}),
      hint: 'Found candidates across the searched sources. Local candidates carry food_id, OFF candidates carry barcode, and USDA candidates carry fdc_id. Each candidate includes nutrition_summary (calories, proteins, carbohydrates, fat) and nutrition_coverage (complete = four core values plus at least four of nine extended nutrients; partial, sparse and empty are insufficient). A complete profile is sufficient. If result.preferred is present, use it as the source without asking which product fits (the user still confirms the plan or log). If there is no preferred candidate and a local/OFF candidate is incomplete while USDA is enabled, inspect or request a USDA search and compare (for a non-English food name, use a concise English generic name in that USDA search); do not present an incomplete profile as final. Otherwise ask the user which one fits (show name, brand, core values, coverage and source; USDA entries carry the most complete vitamins/minerals and their data_type). If the chosen candidate is not local, also ask whether to save it to Foods or log it to the diary only. Then call log_food again with the chosen name, source, identifier (food_id, barcode or fdc_id), and save_to_catalog (true for Foods, false for diary only). For a photo analysis, also pass diary_name in the user\'s current interface language. When saving a new food to Foods, also pass category as one exact built-in category. Local foods are already in Foods and need no save choice.',
    };
  }
  const sourceNames = [
    searchLocal ? 'the local library (Foods, Meals, Recipes)' : null,
    searchOff ? 'Open Food Facts' : null,
    searchUsda ? 'USDA FoodData Central' : null,
  ].filter(Boolean).join(', ');
  return {
    no_match: true,
    suggestion: `No match for "${foodQuery}" in ${sourceNames || 'any enabled food source'}. The user should add the food via the Foods tab — scan a barcode or tap "+" — then ask again.`,
  };
}
