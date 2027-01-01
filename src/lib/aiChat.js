/**
 * AI Chat — OpenAI-compatible API layer with tool use (function calling)
 * One protocol: Chat Completions. Calls are made client-side with the user's
 * own API key unless the server proxy is env-locked.
 *
 * Tool use flow:
 * 1. Send messages + tool definitions to AI
 * 2. If AI responds with tool_use, execute the tool and send result back
 * 3. Repeat until AI responds with text (max 5 tool rounds)
 */
import { NUTRIMENTS } from './nutrition.js';
import { getOpenAIChatParams } from './openai-chat-params.js';
import { aiModelFor, aiRequiresApiKey, normalizeAiBaseUrl } from './ai-endpoint.js';
import { FOOD_CATEGORIES, MEAL_CATEGORIES } from './library-categories.js';

const FOOD_CATEGORY_NAMES = FOOD_CATEGORIES.map(c => c.name);
const MEAL_CATEGORY_NAMES = MEAL_CATEGORIES.map(c => c.name);

// Errors shown in the Trace chat are built at call time in the current
// locale. Raw upstream/server error payloads are passed through untouched;
// only client-authored copy is translated, with English fallbacks.
async function _say(key, fallback, values) {
  try {
    const { get } = await import('svelte/store');
    const { _ } = await import('svelte-i18n');
    const t = get(_);
    const value = t(key, values != null ? { values } : undefined);
    return value && value !== key ? value : fallback;
  } catch {
    return fallback;
  }
}

// Nutrition schema for the propose_* tools — generated from the canonical
// NUTRIMENTS list so adding a new nutrient anywhere in the app automatically
// makes it estimable by Trace, without a second place to edit. Mini-class
// models (gpt-4o-mini etc.) read `properties:` as a literal allow-list, so
// listing every NT-tracked key explicitly is what gets them to send
// fiber / sugars / sat-fat / sodium / vitamin-d / iron / calcium / etc.
// instead of just the four headline macros.
const NUTRITION_SCHEMA = (() => {
  const properties = {};
  for (const n of NUTRIMENTS) properties[n.id] = { type: 'number' };
  return {
    type: 'object',
    description:
      'Estimated nutrition values keyed by NutriTrace nutriment ID. All numeric. ' +
      '`calories` is required. ESTIMATE EVERY KEY YOU CAN — fiber, sugars, sodium, ' +
      'saturated fat, cholesterol, vitamins, minerals — anything the food contains ' +
      'in non-trivial amounts. Omit a key only when the value would genuinely be ~0 ' +
      "or you have no basis to estimate it. Don't restrict yourself to the four " +
      'headline macros; the user wants the full nutrition profile.',
    properties,
    required: ['calories'],
    // No `additionalProperties` — some OpenAI-compatible gateways use a
    // strict JSON Schema subset and reject that field. JSON Schema default
    // behavior allows extras anyway, and NUTRIMENTS already enumerates every
    // supported key in `properties`.
  };
})();

// Human-readable list for the system prompt, so the AI knows at a glance
// what nutriment IDs are valid without having to re-read the JSON schema.
const NUTRIMENT_ID_LIST = NUTRIMENTS.map(n => n.id).join(', ');

const INGREDIENT_SCHEMA = {
  type: 'object',
  description:
    'One ingredient used in the Meal/Recipe. Reference an existing local food ' +
    'with food_id plus portion/unit/quantity, OR omit food_id and provide name, ' +
    'portion, unit and a full estimated nutrition profile for that portion. ' +
    'A custom ingredient does not have to exist in Foods.',
  properties: {
    food_id: { type: 'number', description: 'Optional local Foods id to reuse. Prefer this when the ingredient already exists in Foods.' },
    name: { type: 'string', description: 'Ingredient name (required when food_id is omitted).' },
    portion: { type: 'number', description: 'Amount used per one portion. Defaults to the local food portion, or 100 for a custom ingredient.' },
    unit: { type: 'string', description: 'Unit of portion: g, ml, piece, serving, slice, etc. Defaults to the local food unit or g.' },
    quantity: { type: 'number', description: 'Optional number of portions; defaults to 1. The total used is portion × quantity.' },
    brand: { type: 'string', description: 'Optional brand for a custom ingredient.' },
    notes: { type: 'string', description: 'Optional ingredient note.' },
    nutrition: NUTRITION_SCHEMA,
  },
  required: [],
};

// ── Tool definitions (shared by every call) ───────────────────────────────────
export const TOOLS = [
  {
    name: 'get_wellness_data',
    description: 'Get wellness/fitness metrics for a date range. Returns daily data including steps, calories burned, distance, active minutes, sleep (duration, stages, score, efficiency), heart rate (resting HR, HRV, SpO2), respiratory rate, readiness score, stress score, skin temp, VO2 max, and more. Sources: Fitbit, Garmin, Health Connect.',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start date (YYYY-MM-DD)' },
        to:   { type: 'string', description: 'End date (YYYY-MM-DD)' },
      },
      required: ['from', 'to'],
    },
  },
  {
    name: 'get_body_composition',
    description: 'Get body composition data from Withings scale for a date range. Returns weight, body fat %, muscle mass, bone mass, body water %, lean mass, fat mass, visceral fat, vascular age, metabolic age, BMR, nerve health, ECG, and segmental analysis.',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start date (YYYY-MM-DD)' },
        to:   { type: 'string', description: 'End date (YYYY-MM-DD)' },
      },
      required: ['from', 'to'],
    },
  },
  {
    name: 'get_diary',
    description: 'Get the food diary for ONE specific date only. Returns meals + food items (portions, quantities, brand, per-item notes), nutrition breakdown (calories, protein, carbs, fat), body stats (with explicit `weight_unit` / `length_unit` so you don\'t guess), water intake (ml), any free-text "day notes" the user wrote (sleep, energy, cravings, context), and any manually-logged activities for that day (name, kcal burned, duration, distance, source). DO NOT use this tool for streak questions, "how many days have I been logging", "when did I start tracking", consecutive-day counts, or any multi-day aggregate — for those use get_logging_streak (streak) or get_diary_averages (averages over a window). This tool is for a single calendar date only. Each meal item carries a uuid for delete_diary_item or edit_diary_item; a Quick Calories entry has type: "quick_calories".',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Date (YYYY-MM-DD)' },
      },
      required: ['date'],
    },
  },
  {
    name: 'get_meals',
    description: 'Get the user\'s saved Meals and Recipes from their library. Returns each one with its items (portions, quantities, per-item notes), totals (calories, macros), and any meal-level notes. Use this in the mandatory LOCAL LIBRARY FIRST check for any food/dish/recipe request; pass query to filter by name. The user\'s saved Meals and Recipes take priority over external catalogues.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional case-insensitive name filter. Omit to return all (capped at 50).' },
      },
    },
  },
  {
    name: 'get_workouts',
    description: 'Get recorded workouts/exercises for a date range. Returns activity name, duration, distance, calories, average/max heart rate, steps, and whether GPS route data is available.',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start date (YYYY-MM-DD)' },
        to:   { type: 'string', description: 'End date (YYYY-MM-DD)' },
      },
      required: ['from', 'to'],
    },
  },
  {
    name: 'get_goals',
    description: 'Get the user\'s nutrition and wellness goals. Returns calorie, macro, and other nutrient targets.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'add_activity_entry',
    description: 'Log an exercise/activity entry to the user\'s Diary Activity section. Use this when the user describes a workout or physical activity ("I hiked 10 miles", "did 45 min of yoga"). Each entry offsets the day\'s calorie goal per the user\'s policy. The Diary → Show activity section setting must be enabled; if it is off, tell the user where to enable it. If the user provides a calorie number, pass it as kcal and use source="user_stated". If you estimated kcal from body profile + duration/MET, use source="ai_estimated" and tell the user the estimate so they can correct it. If the user did not supply a calorie number and auto-estimation is unavailable, ask them for one or estimate it from weight, MET and duration before passing kcal. When the activity clearly maps to a standard MET value (running at a known pace, cycling at a known speed, swimming laps, etc.), also pass the met value so the entry participates in the compendium-based auto-calc going forward. Set is_template=true only when the user explicitly asks to save a reusable template (e.g. "save this as my evening bike commute").',
    parameters: {
      type: 'object',
      properties: {
        date:         { type: 'string', description: 'Date the activity happened (YYYY-MM-DD). Defaults to today if omitted.' },
        name:         { type: 'string', description: 'Short label for the activity, e.g. "Morning hike", "Yoga", "Bike commute".' },
        kcal:         { type: 'number', description: 'Calories burned (positive integer).' },
        duration_min: { type: 'number', description: 'Optional duration in minutes.' },
        distance:     { type: 'string', description: 'Optional free-text distance, e.g. "10 mi" or "5 km".' },
        source:       { type: 'string', description: 'Provenance: "user_stated" if the user gave a number, "ai_estimated" if you computed it, "compendium" if you matched a canonical MET-scored activity.' },
        met:          { type: 'number', description: 'Optional 2024 Adult Compendium MET value for the activity. Pass it when the activity clearly maps to a canonical entry (e.g. running 8 km/h = 8.3, cycling 20 km/h = 8.0, yoga hatha = 2.5). Enables deterministic per-day recomputation on weight change. Omit for ambiguous or freeform activities.' },
        is_template:  { type: 'boolean', description: 'Optional. Set true only when the user explicitly asks to save the activity as a reusable template (e.g. "add this as my evening bike commute template"). Default false.' },
      },
      required: ['name', 'kcal'],
    },
  },
  {
    name: 'get_diary_averages',
    description: 'Get the user\'s average daily nutrition intake over the last N days, plus logging consistency. Returns average calories, protein, carbs, fat, water, and other nutrients. Also returns how many days were logged vs total days (consistency %), and weight change over the period if available. Use this to compare actual intake against goals and offer evidence-based goal adjustment suggestions. Also use it to verify a logging streak: if days_logged equals period_days, the user has logged every day in that window; expand the period to find where the streak breaks.',
    parameters: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'Number of days to average over. Common: 7, 14, 28, 42 for typical averages; 90, 180, 365, 730, 3650 for streak verification or long-history users (e.g. someone who imported years of MyFitnessPal data). Capped at 3650 (10 years).' },
      },
      required: ['days'],
    },
  },
  {
    name: 'get_logging_streak',
    description: 'Get the user\'s current diary-logging streak — the count of consecutive days they have recorded ANY content in the diary (food items, water, body stats, or day notes), walking backward from today (or yesterday if today is not yet logged so an ongoing day isn\'t penalized). Matches what users mean by "I\'ve been tracking for X days in a row" — engagement with the diary, not strictly food entries. Use this for any "how long is my streak", "do I have a streak", "when did my streak start" question. This is the correct tool for streak questions; do NOT abuse get_diary_averages with a huge days argument to infer the streak — the streak walk terminates naturally at the first gap regardless of how long the user has been logging, so this tool is cheaper and authoritative. Returns { streak_days, streak_start, streak_end, today_logged }. streak_days=0 when the most recent logging was 2+ days ago.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'get_fasting_history',
    description: 'Get the user\'s intermittent-fasting history if they have the tracker enabled. Returns the last N completed fasts (start_at, end_at, duration_hours, goal_hours, met_goal), plus summary stats: average duration, longest fast, current daily streak, longest streak, and total count. Use this when the user asks about their fasting performance, streaks, recent fasts, or how their schedule is going. Returns an empty list if fasting is disabled or no fasts are logged.',
    parameters: {
      type: 'object',
      properties: {
        days: { type: 'number', description: 'How many days of history to return (default 30, max 365).' },
      },
    },
  },
  {
    name: 'get_adaptive_tdee',
    description: 'Get the user\'s learned/adaptive TDEE (Total Daily Energy Expenditure) if they have enough history. Adaptive TDEE is computed from 35 days of weight trend × calorie intake using linear regression. Returns { ready, tdee, trendKgPerWeek, confidence, weightSource, daysAvailable, daysRequired }. When ready is false, the user doesn\'t yet have enough logged days (returns daysAvailable / daysRequired so you can tell them how close they are). Use this when the user asks about their actual calorie burn, learned/adjusted TDEE, weight trend, or whether their fixed goal is still right for them.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'log_food',
    description: "Log a REAL FOOD entry to the user's diary with full nutrition (protein, carbs, fat, fiber, sodium, vitamins, etc. — NOT just calories). USE THIS — not log_quick_calories — whenever the user NAMES a food they want to log.\n\nLOCAL LIBRARY FIRST: search the user's own library across ALL THREE sections — Foods, Meals and Recipes — before any external catalogue. log_food does this automatically without external calls while local matches exist. A saved Meal/Recipe match is returned as a candidate with source 'meal' or 'recipe', kind and meal_id (use log_meal with meal_id; never pass a meal_id to log_food). A local Food candidate has source 'local' and food_id. If local matches are ambiguous or a saved Meal/Recipe matches, nothing is logged until the user chooses. Only when the local library has no match, or the user explicitly asks for OFF/USDA, are external sources searched.\n\nSEARCHES ALL ENABLED SOURCES AFTER THE LOCAL CHECK: (1) the user's local food catalog; (2) Open Food Facts (via the local mirror when enabled); (3) USDA FoodData Central when Settings → Food Sources → USDA is enabled with an API key. If exactly one exact name match exists across the searched sources and its nutrition profile is complete, it is logged automatically. If the profile is incomplete, nothing is logged: the tool returns needs_nutrition_confirmation with the candidate and any USDA fallback. Otherwise the tool returns candidates. Local Food candidates have source \"local\" and carry \"food_id\"; saved Meal/Recipe candidates have source \"meal\" or \"recipe\", \"kind\" and \"meal_id\"; OFF candidates carry \"barcode\"; USDA candidates carry \"fdc_id\" and \"data_type\". Each candidate carries nutrition_summary (calories, proteins, carbohydrates, fat) and nutrition_coverage. A complete candidate has all four core values plus at least four of nine extended nutrients (fiber, sugars, saturated-fat, sodium, cholesterol, calcium, iron, potassium, vitamin-d); partial, sparse and empty are insufficient. If the result has a preferred candidate (a single confident, more complete USDA fallback), use it as the source for the plan or log without asking which product fits; the user still confirms. Otherwise present the candidates to the user and ask which one fits, then call log_food again with the chosen name and \"source\"; for a local candidate pass its \"food_id\", for an OFF candidate its \"barcode\", and for a USDA candidate its \"fdc_id\". If the user says the food is already in My Foods, pin \"source\":\"local\" and use that local candidate's \"food_id\" instead of creating a new food. USDA entries usually carry the most complete vitamins and minerals. NUTRITION COVERAGE: complete means all four core values plus at least four of nine extended nutrients; partial, sparse and empty are insufficient. Never present an insufficient local or OFF profile as final. For external (non-local) candidates with no preferred USDA fallback and USDA enabled, search USDA and compare (for a non-English food name, use a concise English generic name in that USDA search); for local foods, meals and recipes do not replace them automatically — warn the user and search external sources only if the user asks or rejects the local match. When no source is complete, tell the user which core or extended values are missing and ask before using the incomplete food.\n\nFOOD LIBRARY vs DIARY ONLY: local foods are already in Foods, so do not ask for them. A newly found OFF/USDA food needs the user's choice before writing: ask whether to save it to Foods or log it to the diary only, together with any candidate or portion confirmation. Pass save_to_catalog=true for Foods or false for diary only. If the user has not chosen, call log_food without save_to_catalog; it returns {needs_catalog_choice:true} and writes nothing. Ask the user, then retry with save_to_catalog set. Never choose for the user.\n\nMEAL PHOTO: never use log_food as a search step for a photo. First use search_foods (and get_meals for local recipes/meals) to build a plan, present it and wait for the user's confirmation. For a whole dish, log it once after confirmation; for separate components, call log_food once per component after confirmation so each becomes its own separate diary entry. Ask once in the plan whether new foods should be saved to Foods or only to the diary, and pass the same save_to_catalog value to each log_food call. Never collapse a multi-component meal into one quick-calories entry. If candidates come back, ask which one fits; never pick one yourself when there is no preferred candidate. If a preferred USDA candidate is present, use it for the plan if it matches the food; the user still confirms the plan.\n\nRETURN SHAPES — branch on these:\n- {ok: true, meal_name, food_name, kcal, source, in_foods_library, ...} — logged. Use meal_name (the actual name, not just an index) when you confirm to the user; do NOT assume the meal name from the index you passed. If in_foods_library is false, the entry is a diary-only snapshot.\n- {candidates: [...], local_first: true} — local library matches from Foods, Meals and Recipes; no external source was searched. For a saved Meal/Recipe call log_meal with its meal_id and the chosen diary meal; for a local Food call log_food with source 'local' and its food_id. Ask the user which local match fits when there are several; do not replace local matches with external foods. Search externally only if the user rejects them or explicitly asks for OFF/USDA.\n- {candidates: [...]} — multiple plausible matches across the external sources (OFF/USDA). Each candidate has nutrition_summary and nutrition_coverage. If a preferred candidate is present, use it without asking which product fits; otherwise inspect coverage and, when a local/OFF candidate is insufficient and USDA is enabled, search USDA and compare. Show names, source, core values and coverage; ask which one fits when there is no preferred candidate. Then call log_food again with the chosen name, source and identifier (food_id, barcode or fdc_id). If the chosen candidate is not local, also ask save_to_catalog. - {needs_nutrition_confirmation: true, candidate, message, usda_fallback?, preferred?} — nothing was logged because the candidate's nutrition profile is insufficient. Tell the user what is missing, use preferred if present, otherwise use usda_fallback or ask whether to use the incomplete food anyway. Only after the user explicitly agrees, call log_food again with the same identifier and accept_incomplete=true.\n- {needs_catalog_choice: true, food_name, source, ...} — nothing was logged. Ask whether to save this new food to Foods or only to the diary; then call log_food again with the same identifier/portion/meal and save_to_catalog=true or false.\n- {no_match: true, suggestion} — nothing found. Tell the user to add the food via the Foods tab (barcode scan or manual entry) and then try again.\n- {no_nutrition: true, food_name, as_prepared_only, message}: Open Food Facts has the product but no \"as sold\" values, so nothing was logged. Relay the message; do not log it another way (such as quick calories) to force it in.\n- {error: \"...\"} — something else went wrong. Relay verbatim.\n\nDO NOT CALL THIS TOOL when the user wants a food SAVED rather than LOGGED (\"create a food called X\", \"add it to my foods\", \"save it but don't log it\", \"don't add it to my diary\"). That always writes a diary entry. Use propose_food instead: its card has a Save to Foods button and touches nothing else.",
    parameters: {
      type: 'object',
      properties: {
        food:     { type: 'string', description: 'The food name as the user said it. Plain natural language: "apple", "Greek yogurt", "Honey Nut Cheerios", "chicken breast", "olive oil". Brand can be included if mentioned ("Chobani Greek yogurt").' },
        meal:     { type: 'number', description: 'Meal index per the YOUR MEALS list in the system prompt. NEVER hardcode 0=breakfast/1=lunch/etc — that\'s only correct for the default meal layout. Match the user\'s named meal to its position in YOUR MEALS and pass that index. If the user did not name a meal and it isn\'t clearly implied, ASK them which meal.' },
        portion:  { type: 'number', description: 'OPTIONAL portion amount. If omitted, the food\'s stored serving size is used (100g for fresh OFF lookups). Pass when the user specifies an amount: 200 for "200g of chicken", 150 for "150ml of milk", 1 for "1 cup of cereal".' },
        unit:     { type: 'string', description: 'OPTIONAL portion unit (g, ml, oz, cup, tbsp, slice, piece). Defaults to the food\'s stored unit. Only pass if the user specified a unit DIFFERENT from grams.' },
        quantity: { type: 'number', description: 'OPTIONAL number of servings, defaults to 1. Use for "two apples" (quantity=2) or "half a banana" (quantity=0.5). Most asks use the default; portion+unit handles grams/ml directly.' },
        date:     { type: 'string', description: 'Optional YYYY-MM-DD; defaults to today.' },
        source: {
          type: 'string',
          enum: ['local', 'off', 'usda'],
          description: 'Optional source to pin after a candidates result: "local" searches only the local foods, "off" only Open Food Facts, "usda" only USDA FoodData Central.',
        },
        food_id: {
          type: 'number',
          description: 'Optional local food id from a candidates result. When passed, log_food logs that exact local food, scaled to the requested portion, instead of searching.',
        },
        barcode: {
          type: 'string',
          description: 'Optional Open Food Facts barcode from a candidates result. When passed, log_food loads that exact product (or the matching local food) instead of searching.',
        },
        fdc_id: {
          type: 'string',
          description: 'Optional USDA FoodData Central id of the chosen candidate. When passed, log_food fetches that exact product (full vitamin/mineral detail) and logs it. Requires USDA enabled with a key.',
        },
        save_to_catalog: {
          type: 'boolean',
          description: 'For a new OFF/USDA food (not a local food): true saves it to Foods; false keeps it diary-only. Leave unset until the user explicitly chooses. Without it, log_food returns needs_catalog_choice and writes nothing.',
        },
        diary_name: {
          type: 'string',
          description: 'Localized diary display name in the user\'s current interface language (max 120 chars). Always pass this for a confirmed log_food call from a meal-photo analysis, even when the user writes in another language or the source name is English. Use a natural dish/component name in that language. It changes only the diary entry name, never the Foods library row; keep food_id/barcode/fdc_id for lookup. Preserve the same diary_name when retrying after needs_catalog_choice. Optional for ordinary text-only logging.',
        },
        category: {
          type: 'string',
          enum: FOOD_CATEGORY_NAMES,
          description: 'For a NEW OFF/USDA food saved to Foods (save_to_catalog=true): required. Pick one exact built-in category by the product\'s main food identity. Never invent or translate a category name; use "Другое" only if no specific category fits. Do not pass for diary-only logging (save_to_catalog=false) or for an existing local food.',
        },
        accept_incomplete: {
          type: 'boolean',
          description: 'Set to true ONLY after the user explicitly agrees to log a food whose nutrition_coverage is partial, sparse or empty. Without it, log_food writes nothing and returns needs_nutrition_confirmation with the candidate and any USDA fallback.',
        },
      },
      required: ['food', 'meal'],
    },
  },
  {
    name: 'search_foods',
    description: 'Read-only search with LOCAL-FIRST ordering for foods, meals and recipes. Use this FIRST for any food, product, dish, meal or recipe request (including PHOTO analysis and text logging) to look up a whole dish or each component WITHOUT writing to the diary or to the library. It checks the user\'s local Foods, Meals and Recipes before any external catalogue. While local matches exist it returns {candidates: [...], local_first: true} and does NOT query Open Food Facts or USDA. Local Food candidates carry source "local" and food_id; saved Meal/Recipe candidates carry source "meal" or "recipe", kind and meal_id. Use log_meal with meal_id for a saved Meal/Recipe and log_food with source "local" and food_id for a local Food. Only when the local library has no match does it search Open Food Facts and USDA FoodData Central (when enabled), returning {match}, {candidates} or {no_match}. Candidates include nutrition_summary and nutrition_coverage: complete means all four core values (calories, proteins, carbohydrates, fat) plus at least four of nine extended nutrients, while partial, sparse and empty are insufficient. If an OFF match is insufficient and USDA is enabled, the tool searches USDA and may return a preferred candidate (one confident, more complete match). Use preferred as the source when it matches; otherwise ask the user which one fits. For a non-English food name, pass a concise English generic name when searching USDA. Present the result to the user and ask for confirmation; only after the user confirms call log_food (or log_meal for a saved Meal/Recipe) with the chosen name, source and identifier (food_id, barcode, fdc_id or meal_id). Never call log_food as a search step.',
    parameters: {
      type: 'object',
      properties: {
        food: { type: 'string', description: 'Food or dish name to search for.' },
        source: { type: 'string', enum: ['local', 'off', 'usda'], description: 'Optional source to pin. Omit for local-first search across Foods, Meals and Recipes, then external sources only if there are no local matches. Use off or usda only to follow up after rejecting local matches or when the user explicitly asks for external data.' },
        food_id: { type: 'number', description: 'Optional local food id from a previous result.' },
        barcode: { type: 'string', description: 'Optional Open Food Facts barcode from a previous result.' },
        fdc_id: { type: 'string', description: 'Optional USDA FoodData Central id from a previous result.' },
      },
      required: ['food'],
    },
  },
  {
    name: 'log_meal',
    description: 'Log a saved Meal or Recipe from the user\'s library to a diary meal. Use get_meals to find its id. Show the user what will be logged and ask for confirmation before calling. Does not create a new food. For a confirmed meal-photo analysis, pass diary_name with a natural localized name in the user\'s current interface language; this only names the diary snapshot and never renames the saved Meal/Recipe. Returns {ok:true, meal_name, food_name, ...} after writing.',
    parameters: {
      type: 'object',
      properties: {
        meal_id: { type: 'number', description: 'The saved Meal/Recipe id from get_meals.' },
        meal: { type: 'number', description: 'Diary meal index per YOUR MEALS.' },
        date: { type: 'string', description: 'Optional YYYY-MM-DD; defaults to today.' },
        quantity: { type: 'number', description: 'Optional number of servings, defaults to 1.' },
        diary_name: { type: 'string', description: 'Localized diary display name in the user\'s current interface language (max 120 chars). Required for every confirmed log_meal call from a meal-photo analysis. The saved Meal/Recipe keeps its original name; only the diary snapshot uses diary_name. Optional for ordinary text-only logging.' },
      },
      required: ['meal_id', 'meal'],
    },
  },
  {
    name: 'replace_meal_with_usda',
    description: "Replace the ordinary food entries of one meal with matching USDA FoodData Central foods. Use ONLY when the user explicitly asks to re-log, replace or switch a meal to USDA (for example \"перелогинь завтрак по USDA\"). Requires the user's USDA FoodData Central key to be enabled. It leaves quick-calorie entries, unmatched foods and foods whose amount cannot be converted to grams/ml unchanged. The client shows a confirmation listing old -> new before anything is written. Use the meal index from YOUR MEALS. New USDA foods also need a catalog choice: ask the user whether to save them to Foods or add them only to the diary, and pass save_to_catalog=true/false. If it is unset while new foods are needed, the tool returns {needs_catalog_choice:true} and changes nothing; ask, then retry with the flag. The confirmation dialog states the chosen behavior. Do not claim anything changed when the result is cancelled, needs a catalog choice, or has no replacements.",
    parameters: {
      type: 'object',
      properties: {
        meal: { type: 'number', description: 'Meal index per YOUR MEALS in the system prompt. NEVER hardcode 0=breakfast/1=lunch/etc.' },
        date: { type: 'string', description: 'Optional YYYY-MM-DD; defaults to today.' },
        save_to_catalog: { type: 'boolean', description: 'For new USDA foods needed by the replacement: true saves them to Foods; false adds them to the diary only. Ask the user and leave unset while the choice is unknown; the tool then returns needs_catalog_choice without changing anything.' },
        categories: {
          type: 'object',
          additionalProperties: { type: 'string', enum: FOOD_CATEGORY_NAMES },
          description: 'Map of each new USDA food name (or fdc_id) to its exact built-in Foods category. Required when save_to_catalog=true for a meal with new USDA foods. The tool returns the new food_names in needs_catalog_choice or needs_categories; use those exact names as keys. Never invent categories; use "Другое" only if none fits.',
        },
      },
      required: ['meal'],
    },
  },
  {
    name: 'log_quick_calories',
    description: 'Log a Fitbit/MFP-style "Quick Calories" entry to the user\'s diary — a row with ONLY a calorie number (and optionally protein/carbs/fat), no food, no portion. Use this STRICTLY when the user gives a kcal number WITHOUT naming a food: "log 200 calories for lunch", "add 1200 kJ to dinner", "punch in 350 quick calories", "log 240 kcal with 20g protein for snack". If the user names a food ("add an apple", "log Greek yogurt", "two slices of bread") use log_food INSTEAD — that path logs full nutrition and lets the user choose whether to save it to Foods or keep it diary-only. If the user gives kJ, convert to kcal yourself (1 kcal = 4.184 kJ). Returns { error } if the user has disabled Quick Calories in Settings → Diary.',
    parameters: {
      type: 'object',
      properties: {
        meal:      { type: 'number', description: 'Meal index per YOUR MEALS in the system prompt. NEVER hardcode 0=breakfast etc — that\'s only correct for the default meal layout.' },
        kcal:      { type: 'number', description: 'Calories as a positive integer in kcal. If the user said kJ, convert: kcal = kj / 4.184.' },
        name:      { type: 'string', description: 'Optional short label (max 60 chars). Defaults to "Quick Calories" when omitted. For a photo analysis use the current interface language.' },
        protein_g: { type: 'number', description: 'OPTIONAL protein in grams. Only pass if the user explicitly mentioned a protein number; do not estimate from calories.' },
        carbs_g:   { type: 'number', description: 'OPTIONAL carbohydrates in grams. Only pass if the user explicitly mentioned a carbs number; do not estimate.' },
        fat_g:     { type: 'number', description: 'OPTIONAL fat in grams. Only pass if the user explicitly mentioned a fat number; do not estimate.' },
        date:      { type: 'string', description: 'Optional YYYY-MM-DD; defaults to today.' },
      },
      required: ['kcal'],
    },
  },
  {
    name: 'propose_quick_calories',
    description: 'Propose a Quick Calories entry for the user to REVIEW before anything is written to the diary. This tool DOES NOT WRITE to the diary, DOES NOT CREATE a food, and DOES NOT LOG anything — it ONLY displays an estimate card with Discard / Add to Diary buttons for the user to confirm. Treat the tool returning `ok: true` as "the card was shown to the user", NOT as "the food was logged". After calling this tool you MUST NOT say things like "I\'ve added X" or "Logged X to your diary" — the user has not yet confirmed. Instead say something like "Here\'s my estimate — tap Add to Diary to log it." Use this tool whenever the user attaches a meal photo and wants a quick kcal-style log (no permanent food row needed), or when they explicitly say "log this quick", "add this as quick calories", "quick add this". For photos where the user wants a reusable food (not a kcal-only entry), use propose_food instead.',
    parameters: {
      type: 'object',
      properties: {
        name:        { type: 'string',  description: 'Short descriptive name for what you see, in the user\'s current interface language for a meal photo (e.g. "Grilled chicken sandwich + fries", "Bowl of oatmeal with berries"). Max 60 chars.' },
        meal:          { type: 'number', description: 'Meal index the entry will be filed under: 0=breakfast, 1=lunch, 2=dinner, 3=snacks. Defaults to 3 if you cannot tell from context. The user can change this on the card before committing.' },
        date:          { type: 'string', description: 'Optional YYYY-MM-DD; defaults to today.' },
        serving_grams: { type: 'number', description: 'STRONGLY RECOMMENDED for photo estimates. Estimated weight of the food in the photo, in grams. Lets the user sanity-check the basis of the nutrition estimate ("if you think this is 350 g, but it\'s actually 500 g, scale the calories up"). Provide this whenever the food has a sensible weight; omit only for things that don\'t weigh meaningfully on their own (e.g. a glass of water).' },
        serving_size:  { type: 'string', description: 'Optional plain-language serving description ("1 plate", "medium bowl", "1 slice"). Use ALONGSIDE serving_grams to add useful context, or INSTEAD of it for items where grams aren\'t meaningful.' },
        nutrition:     NUTRITION_SCHEMA,
      },
      required: ['name', 'nutrition'],
    },
  },
  {
    name: 'propose_food',
    description: 'Propose a FOOD entry for the user to REVIEW before anything is created. This tool DOES NOT WRITE to the Foods library, DOES NOT WRITE to the diary — it ONLY displays a review card so the user can decide to (a) Save to Foods only, (b) Save to Foods & Diary, (c) Diary Only (no Foods row), or (d) Discard. Treat the tool returning `ok: true` as "the card was shown", NOT as "the food was saved" or "added to diary". After calling this tool you MUST NOT say things like "I\'ve added X to your Foods" or "Added X to your diary" — the user has not yet confirmed. Say something like "Here\'s my estimate — pick Save to Foods to keep it for later, Save to Foods & Diary to also log it, or Diary Only for a one-off entry." Use this when the user wants a REUSABLE food (not a one-off kcal entry): "add this to my foods", "save this as a food", "remember this for later", "create a food entry for this". ALSO USE THIS as the manual-estimate bypass for log_food: when the user explicitly asks you to estimate a named food without searching the database ("don\'t search, just estimate a currywurst", "you estimate it and log it"), pass your best-guess nutrition here so the user reviews the numbers on the card and picks Save to Foods & Diary, or Diary Only if they do not want it in Foods. FOOD BASIS RULE: nutrition for gram/ml foods is stored per 100 g/ml. Pass the amount being logged in `portion`/`unit` (for example 45 g bread, with nutrition for 45 g); the library row is automatically normalized to 100 g/ml. Use a portion basis only when the user explicitly specified that portion ("2 slices", "1 capsule"): pass unit "serving" (or "slice"/"piece"), portion 1, and `serving_grams` for that portion\'s weight. Never use an arbitrary gram estimate such as 45 g or 50 g as the food basis. The card itself asks the user where to save; do not create a food or assume the choice before the user taps a button.\n\nThis is the ONLY tool that can create a food without logging it, and it works with or without a photo. When the user asks for a food to be created and says not to log it, this is the tool, and the answer is to point them at the card\'s Save to Foods button.',
    parameters: {
      type: 'object',
      properties: {
        name:      { type: 'string', description: 'Short food name, in the user\'s current interface language for a meal photo (e.g. "Chicken Pot Pie", "Grilled Salmon Bowl"). Max 60 chars.' },
        brand:     { type: 'string', description: 'Optional brand name if it looks like packaged food.' },
        portion:   { type: 'number', description: 'Amount being logged on the card; the nutrition values you pass are PER this amount. For a default gram/ml food this is the eaten amount (for example 45 for 45 g); the library row is stored per 100 g/ml. For an explicitly specified portion use 1 together with unit serving/slice/piece.' },
        unit:      { type: 'string', description: 'Portion unit, defaults to "g". Use g/ml for the default 100 g/ml basis; use serving/slice/piece only when the user explicitly specified that portion.' },
        serving_grams: { type: 'number', description: 'Only for an explicitly specified portion: the weight in grams of one portion when unit is serving/slice/piece and portion is 1. Stored as the food\'s serving conversion.' },
        nutrition: NUTRITION_SCHEMA,
        notes:     { type: 'string', description: 'OPTIONAL human-friendly serving descriptor saved to the food\'s Notes field (e.g. "14 chips", "1/4 cup uncooked", "1 medium slice", "approx 1 cup cooked"). Lets the user see what the per-portion weight actually corresponds to in everyday terms. Shown in the diary when "Show item notes" is enabled in Settings. Skip when the portion + unit already says everything that needs saying.' },
        category:  { type: 'string', enum: FOOD_CATEGORY_NAMES, description: 'REQUIRED. One exact built-in Foods library category chosen by the product\'s main food identity. Used if the user saves the proposed food to Foods. Never invent or translate a category name; use "Другое" only if no specific category fits.' },
      },
      required: ['name', 'nutrition', 'category'],
    },
  },
  {
    name: 'propose_meal',
    description: 'Propose a saved Meal or Recipe for the user to REVIEW before anything is created. This tool DOES NOT WRITE to the library; it only displays a card with every ingredient and the full nutrition, plus Save, Save & Log, and Discard actions. Treat {ok:true} as "the card was shown", not "saved". Use kind="recipe" for a composed/cooked dish that yields servings (a pie, soup, casserole; nutrition stored per serving), and kind="meal" for a reusable combination of foods (a habitual breakfast or lunch plate; nutrition stored for the whole combination). For a finished dish the user calls a recipe, use this instead of propose_food. Every ingredient MUST carry a full nutrient profile, not just calories and macros: prefer food_id to reuse a local Foods product and its stored profile; if an ingredient is not in Foods, you may still include it as a custom ingredient with name, portion, unit and full estimated nutrition — it does NOT need a Foods row. The final Meal/Recipe must have all four core values (calories, proteins, carbohydrates, fat) plus at least four of nine extended nutrients (fiber, sugars, saturated-fat, sodium, cholesterol, calcium, iron, potassium, vitamin-d); otherwise the tool returns an error, saves nothing, and asks for the missing estimates. The card lets the user save it to Meals or Recipes, optionally log it to a chosen diary meal, or discard it. Never say it was saved until the user taps a button. PASS exact category from the MEAL_CATEGORIES list. For a recipe, ask for and pass the number of servings (required); the tool divides total nutrition and weight by servings. The app can then log the saved item with log_meal. If a review card is already awaiting the user, do not call propose_meal again; ask them to tap Save, Save & Log, or Discard on the existing card.',
    parameters: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['meal', 'recipe'],
          description: 'recipe = a composed/cooked dish with yield servings; meal = a reusable combination of foods.',
        },
        name: { type: 'string', description: 'Saved item name in the user\'s language. Max 100 chars.' },
        category: { type: 'string', enum: MEAL_CATEGORY_NAMES, description: 'REQUIRED. One exact saved-Meal/Recipe category by the dish identity.' },
        notes: { type: 'string', description: 'Optional note for the saved item.' },
        servings: { type: 'number', description: 'Number of servings the recipe makes. REQUIRED for kind="recipe" and must be a positive integer; ignored for kind="meal".' },
        total_weight_g: { type: 'number', description: 'Optional finished weight in grams for a recipe. Defaults to the sum of ingredient weights; use when the dish loses water during cooking.' },
        ingredients: { type: 'array', items: INGREDIENT_SCHEMA, minItems: 1, maxItems: 50, description: 'Ingredients used for the whole Meal/Recipe. Each entry must either reference food_id or provide name + nutrition.' },
      },
      required: ['kind', 'name', 'category', 'ingredients'],
    },
  },
  {
    name: 'get_activity_log',
    description: 'Get the user\'s manually-logged activity entries from the Diary\'s Activity section (separate from wearable-synced workouts — use get_workouts for those). Each entry has name, kcal burned, duration_min, distance, source, date. Use this when the user asks about manual workouts they logged, exercise they typed in, or activities not synced from a wearable.',
    parameters: {
      type: 'object',
      properties: {
        from: { type: 'string', description: 'Start date YYYY-MM-DD (inclusive).' },
        to:   { type: 'string', description: 'End date YYYY-MM-DD (inclusive).' },
      },
      required: ['from', 'to'],
    },
  },
  {
    name: 'delete_diary_item',
    description: "Delete one existing diary item after the user confirms. Use when the user asks to remove or delete a diary entry or a duplicate (for example \"удали Изюм из завтрака\"). Take the item's uuid from get_diary for that date. The app shows a confirmation dialog with the item and its meal; nothing is deleted until the user confirms. Returns {ok: true, deleted} after deletion, {cancelled: true} if the user cancels, or {error}.",
    parameters: {
      type: 'object',
      properties: {
        uuid: { type: 'string', description: 'The uuid of the diary item, taken from get_diary for that date.' },
        date: { type: 'string', description: 'Optional YYYY-MM-DD; defaults to today.' },
      },
      required: ['uuid'],
    },
  },
  {
    name: 'edit_diary_item',
    description: "Edit one existing diary item after the user confirms. Take the item's uuid from get_diary for that date and pass only the fields that change. Normal foods: name, meal (index from YOUR MEALS), portion, unit, quantity, notes. Changing portion/unit rescales the stored nutrition to the new amount. Quick Calories entries: name, meal, notes, quantity, or calories (no portion/unit; calories is the kcal value). The app shows a confirmation listing old -> new; nothing is written until the user confirms. Returns {ok: true, changes, item}, {cancelled: true}, or {error}. To replace a food with a different product, delete this item and log the new food with log_food; replace_meal_with_usda handles a whole meal from USDA.",
    parameters: {
      type: 'object',
      properties: {
        uuid: { type: 'string', description: 'The uuid of the diary item, taken from get_diary for that date.' },
        date: { type: 'string', description: 'Optional YYYY-MM-DD; defaults to today.' },
        name: { type: 'string', description: 'Optional new name shown for the diary entry.' },
        portion: { type: 'number', description: 'Optional new portion amount (positive). Changing it rescales the nutrition.' },
        unit: { type: 'string', description: 'Optional new portion unit (g, ml, slice, piece ...). Changing it rescales the nutrition.' },
        quantity: { type: 'number', description: 'Optional new number of servings (positive).' },
        meal: { type: 'number', description: 'Optional new meal index from YOUR MEALS.' },
        notes: { type: 'string', description: 'Optional notes for this diary entry; an empty string clears them.' },
        calories: { type: 'number', description: 'Quick Calories entries only: new kcal value (positive). For normal foods use portion/quantity or replace the entry.' },
      },
      required: ['uuid'],
    },
  },
  {
    name: 'delete_library_item',
    description: "Delete one Foods, Meal, or Recipe from the shared library after the user confirms. Use search_foods to find a local food's id, or get_meals to find a saved Meal/Recipe id and its kind. The app shows a confirmation dialog with the item's name; nothing is deleted until the user confirms. Returns {ok:true, deleted}, {cancelled:true}, or {error}. Never claim deletion when the result is cancelled or an error. This is NOT for diary entries: use delete_diary_item for those.",
    parameters: {
      type: 'object',
      properties: {
        item_type: { type: 'string', enum: ['food', 'meal', 'recipe'], description: 'Which library section contains the item.' },
        id: { type: 'number', description: 'The item id from search_foods (local food_id) or get_meals (Meal/Recipe id).' },
      },
      required: ['item_type', 'id'],
    },
  },

];

// ── Main entry point ─────────────────────────────────────────────────────────

export async function callAI({ apiKey, model, messages, systemPrompt, tools, onToolCall, baseUrl }) {
  const endpoint = normalizeAiBaseUrl(baseUrl);
  const selectedModel = aiModelFor(endpoint, model);
  if (!selectedModel) {
    throw new Error(await _say('ui_js.ai_chat.oai_model_required', 'OpenAI Compatible provider needs a model name. Set one in Settings → AI Assistant.'));
  }
  // A custom OpenAI-compatible endpoint (Ollama, LM Studio, vLLM, etc.) may
  // not require a key. The public OpenAI endpoint always does.
  if (!apiKey && aiRequiresApiKey(endpoint)) {
    throw new Error(await _say('ui_js.ai_chat.no_api_key', 'No API key configured. Add one in Settings → AI Assistant.'));
  }
  return _callOpenAIWithTools(apiKey || 'no-key', selectedModel, messages, systemPrompt, tools, onToolCall, endpoint);
}

/**
 * Server-side proxy call — used when AI config is env-locked.
 *
 * The API key stays on the server; only messages + systemPrompt + tool
 * schemas are sent. Wire format is OpenAI-shape on both sides of the proxy:
 * messages use `image_url` for images and `tool_calls` / `role:'tool'` for
 * tool use.
 *
 * Tool execution stays client-side — tools touch local DB + UI state the
 * server doesn't have. This function runs the multi-round loop: send
 * messages → if proxy returns toolCalls, execute them locally, append
 * the assistant message + tool result messages, loop. Up to 5 rounds,
 * matching the direct-call cap in _callOpenAIWithTools.
 *
 * Auth: PWA uses cookies + CSRF; native server mode uses a Bearer token
 * (cookies don't persist across the Android WebView's reloads). Matches
 * the pattern in api.js#_fetch — without the Bearer header, env-locked
 * AI calls from Android return 401 even though the chat path looks fine.
 */
export async function callAIProxy({ messages, systemPrompt, tools, onToolCall }) {
  const { apiUrl, isNative, getServerUrl, getAuthToken } = await import('./platform.js');

  let currentMessages = [...messages];
  const MAX_ROUNDS = 5;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const headers = { 'Content-Type': 'application/json' };
    if (isNative && getServerUrl()) {
      const token = getAuthToken();
      if (token) headers['Authorization'] = `Bearer ${token}`;
    } else {
      const csrf = localStorage.getItem('nt:csrf');
      if (csrf) headers['X-CSRF-Token'] = csrf;
    }
    const res = await fetch(apiUrl('/api/ai/chat'), {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({ messages: currentMessages, systemPrompt, tools }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401) throw new Error(await _say('ui_js.ai_chat.proxy_unauthorized', 'Not signed in — sign in again to use AI features.'));
      throw new Error(data.error || await _say('ui_js.ai_chat.proxy_error', `AI proxy error ${res.status}`, { status: res.status }));
    }

    // No tools fired — final reply, return it.
    if (!data.toolCalls || data.toolCalls.length === 0) {
      return data.text || '';
    }

    // Tools fired: append assistant message verbatim, execute each tool
    // locally, append tool result messages, loop for next round.
    currentMessages.push(data.assistantMessage);
    for (const tc of data.toolCalls) {
      if (onToolCall) onToolCall(tc.name);
      const result = await _executeTool(tc.name, tc.args || {});
      currentMessages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(result),
      });
    }
  }

  throw new Error(await _say('ui_js.ai_chat.too_many_rounds', 'Too many tool call rounds'));
}

// ── OpenAI-compatible (with function calling) ───────────────────────────────

async function _callOpenAIWithTools(apiKey, model, messages, systemPrompt, tools, onToolCall, baseUrl = 'https://api.openai.com') {
  const openaiTools = (tools || []).map(t => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));

  let currentMessages = [
    { role: 'system', content: systemPrompt },
    ...messages,
  ];
  const MAX_ROUNDS = 5;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const selectedModel = model || aiModelFor(baseUrl, '');
    const body = {
      model: selectedModel,
      messages: currentMessages,
      ...getOpenAIChatParams({
        baseUrl,
        model: selectedModel,
        hasTools: openaiTools.length > 0,
      }),
    };
    if (openaiTools.length) body.tools = openaiTools;

    // Some self-hosted endpoints (Ollama in particular) reject the
    // Authorization header when it carries a placeholder key. Only send
    // the header when we actually have a key.
    const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
    if (apiKey && apiKey !== 'no-key') headers['Authorization'] = `Bearer ${apiKey}`;

    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || await _say('ui_js.ai_chat.openai_error', `AI API error ${res.status}`, { status: res.status }));

    const choice = data.choices[0];
    const msg = choice.message;

    if (!msg.tool_calls || msg.tool_calls.length === 0) {
      return msg.content || '';
    }

    // Execute tool calls
    currentMessages.push(msg);
    for (const tc of msg.tool_calls) {
      if (onToolCall) onToolCall(tc.function.name);
      const args = JSON.parse(tc.function.arguments || '{}');
      const result = await _executeTool(tc.function.name, args);
      currentMessages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) });
    }
  }

  throw new Error(await _say('ui_js.ai_chat.too_many_rounds', 'Too many tool call rounds'));
}

// ── Tool execution ───────────────────────────────────────────────────────────

let _toolHandler = null;

/** Register the tool handler (called from Trace.svelte) */
export function setToolHandler(handler) { _toolHandler = handler; }

async function _executeTool(name, args) {
  if (!_toolHandler) return { error: await _say('ui_js.ai_chat.tool_handler_missing', 'Tool handler not registered') };
  try {
    return await _toolHandler(name, args);
  } catch (e) {
    return { error: e.message || await _say('ui_js.ai_chat.tool_execution_failed', 'Tool execution failed') };
  }
}
