// Trace's log_food search/logging path. Queries local, OFF and (when
// enabled) USDA, then logs the chosen food with full nutrition.
import { NtApi, API, USDA } from './api.js';
import { usdaEnabled, usdaApiKey } from '../stores/settings.js';
import { addDiaryItem } from '../stores/diary.js';
import { needsFullLookup, offNutritionStatus } from './off-nutrition.js';
import { findSingleExactMatch, mergeCandidates, normalizeName, scaleNutrition } from './usda-match.js';
import { scaleFactor } from './units.js';
import { FOOD_CATEGORIES } from './library-categories.js';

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

function candidateOf(source, food) {
  const c = {
    source,
    name: food.name || '',
    brand: food.brand || '',
    portion: food.portion ?? 100,
    unit: food.unit || 'g',
    calories: Number.isFinite(Number(food.nutrition?.calories)) ? Number(food.nutrition.calories) : null,
  };
  if (source === 'local' && food.id != null) c.food_id = food.id;
  if (source === 'off' && food.barcode) c.barcode = food.barcode;
  if (source === 'usda') {
    c.fdc_id = fdcIdOf(food);
    c.data_type = food.dataType || 'unknown';
  }
  return c;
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

async function logLocal(food, ctx) {
  const item = scaledItem(food, ctx);
  await addDiaryItem(item, ctx.mealIdx, ctx.date);
  return {
    ok: true, date: ctx.date, meal: ctx.mealIdx, meal_name: ctx.mealName,
    food_name: item.name || food.name, portion: item.portion, unit: item.unit,
    quantity: ctx.quantity, kcal: kcalOfItem(item), source: 'local',
    in_foods_library: true,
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
  };
}

export async function logFoodTool({ query, mealIdx, mealName, quantity, portionOverride, unitOverride, date, source, fdcId, foodId, barcode, searchOnly = false, saveToCatalog = null, diaryName = '', category = '' }) {
  const foodQuery = String(query || '').trim();
  if (!foodQuery) return { error: 'food name is required.' };
  const cleanDiaryName = String(diaryName || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const ctx = {
    mealIdx, mealName, quantity, portionOverride, unitOverride, date,
    saveToCatalog: typeof saveToCatalog === 'boolean' ? saveToCatalog : null,
    diaryName: cleanDiaryName,
    category: cleanFoodCategory(category),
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
  const searchOff = !wanted || wanted === 'off';
  const searchUsda = (!wanted || wanted === 'usda') && !!usdaKey;
  const localHits = searchLocal ? localFoods.filter(f => normalizeName(f.name).includes(qNorm)) : [];
  let offHits = [];
  let usdaHits = [];
  const jobs = [];
  if (searchOff) jobs.push(API.searchByName(foodQuery, 1).then(r => { offHits = Array.isArray(r) ? r : []; }).catch(() => {}));
  if (searchUsda) jobs.push(USDA.searchByName(foodQuery, 1, usdaKey).then(r => { usdaHits = Array.isArray(r) ? r : []; }).catch(() => {}));
  await Promise.all(jobs);

  const exact = findSingleExactMatch({ local: localHits, off: offHits, usda: usdaHits }, foodQuery);
  if (exact) {
    if (searchOnly) return { match: candidateOf(exact.source, exact.item) };
    try {
      if (exact.source === 'local') return await logLocal(exact.item, ctx);
      if (exact.source === 'off') return await logOff(exact.item, ctx);
      return await logUsda(exact.item, ctx);
    } catch (e) {
      return { error: 'Failed to log food: ' + (e?.message || String(e)) };
    }
  }

  const sources = {
    local: searchLocal ? localHits.map(f => candidateOf('local', f)) : [],
    off: searchOff ? offHits.map(f => candidateOf('off', f)) : [],
    usda: searchUsda ? usdaHits.map(f => candidateOf('usda', f)) : [],
  };
  const candidates = mergeCandidates(sources, foodQuery);
  if (candidates.length) {
    return {
      candidates,
      hint: 'Found candidates across the searched sources. Local candidates carry food_id, OFF candidates carry barcode, and USDA candidates carry fdc_id. Ask the user which one fits (show name, brand, calories and source; USDA entries carry the most complete vitamins/minerals and their data_type). If the chosen candidate is not local, also ask whether to save it to Foods or log it to the diary only. Then call log_food again with the chosen name, source, identifier (food_id, barcode or fdc_id), and save_to_catalog (true for Foods, false for diary only). For a photo analysis, also pass diary_name in the user\'s current interface language. When saving a new food to Foods, also pass category as one exact built-in category. Local foods are already in Foods and need no save choice.',
    };
  }
  const sourceNames = [
    searchLocal ? 'the local food catalog' : null,
    searchOff ? 'Open Food Facts' : null,
    searchUsda ? 'USDA FoodData Central' : null,
  ].filter(Boolean).join(', ');
  return {
    no_match: true,
    suggestion: `No match for "${foodQuery}" in ${sourceNames || 'any enabled food source'}. The user should add the food via the Foods tab — scan a barcode or tap "+" — then ask again.`,
  };
}
