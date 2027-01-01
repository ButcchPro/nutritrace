<script>
  import AttachImageButton from './AttachImageButton.svelte';
  import { closeOnBack } from '../../lib/back-stack.js';
  import { offNutritionStatus, needsFullLookup } from '../../lib/off-nutrition.js';
  import { missingOmegaFields } from '../../lib/omega-card.js';
  import { findExistingFood } from '../../lib/trace-existing-food.js';
  import { normalizeFoodBasis, MASS_VOLUME_UNITS } from '../../lib/food-basis.js';
  import { isMobileChatDevice, shouldSendOnEnter } from '../../lib/trace-enter-key.js';
  import { FOOD_CATEGORIES, MEAL_CATEGORIES } from '../../lib/library-categories.js';
  import { onMount, onDestroy, tick } from 'svelte';
  import { fly, fade } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { get } from 'svelte/store';
  import { _, locale } from 'svelte-i18n';
  import { uiLocaleInfo } from '../../lib/ai-localization.js';
  import TraceFace from './TraceFace.svelte';
  import { NtApi }     from '../../lib/api.js';
  import { confirmDialog } from '../../stores/confirmDialog.js';
  import { DB, localDateStr } from '../../lib/db.js';
  import { Nutrition, NUTRIMENTS } from '../../lib/nutrition.js';
  // Comma-joined list of every NT-tracked nutriment ID — inlined into the
  // system prompt so the AI knows the full key universe at a glance and
  // doesn't default to "just the four macros".
  const NUTRIMENT_ID_LIST = NUTRIMENTS.map(n => n.id).join(', ');
  const FOOD_CATEGORY_NAMES = FOOD_CATEGORIES.map(c => c.name);
  const FOOD_CATEGORY_LIST = FOOD_CATEGORY_NAMES.join('; ');
  const MEAL_CATEGORY_NAMES = MEAL_CATEGORIES.map(c => c.name);
  const MEAL_CATEGORY_LIST = MEAL_CATEGORY_NAMES.join('; ');
  import NutritionFactsBox from '../ui/NutritionFactsBox.svelte';
  import { readBodyStat, LENGTH_KEYS } from '../../lib/body-stats-unit.js';
  import { callAI, callAIProxy, TOOLS, setToolHandler } from '../../lib/aiChat.js';
  import { aiRequiresApiKey } from '../../lib/ai-endpoint.js';
  import { tracePanelRequest, traceHoldRequest, traceUnread } from '../../stores/traceUi.js';
  import { aiEnabled, aiEffectivelyEnabled, envLocks, aiKeyVerified, aiAssistantName, aiApiKey, aiModel, aiBaseUrl, goals, mealNames, energyUnit, dateFormat, timeFormat, tempUnit, aiGoalInsights, healthConnectEnabled, smartLogVoiceLang, usdaEnabled, usdaApiKey } from '../../stores/settings.js';

  // Resolve the configured voice-input language. Shared with SmartLogModal:
  // 'auto' (default) means use device locale; explicit BCP-47 tags override.
  // See settings.js#smartLogVoiceLang for why device locale alone isn't enough.
  function _resolveVoiceLang() {
    const v = smartLogVoiceLang.get();
    if (v && v !== 'auto') return v;
    return navigator.language || 'en-US';
  }

  // Display name for a diary snapshot. It may be localized independently of
  // the source food/meal name, which stays intact in the shared library.
  function _cleanDiaryName(value) {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  }

  function _cleanFoodCategory(value) {
    const category = typeof value === 'string' ? value.trim() : '';
    return FOOD_CATEGORY_NAMES.includes(category) ? category : '';
  }
  import { currentUser } from '../../stores/auth.js';
  import SmartLogModal from '../diary/SmartLogModal.svelte';
  import { showError, showSuccess } from '../../stores/toast.js';
  import { isNative, getServerUrl, getAuthToken, apiUrl } from '../../lib/platform.js';
  import { acquireScreenWakeLock } from '../../lib/wake-lock.js';
  import { foldText } from '../../lib/search-text.js';


  // ── State ──────────────────────────────────────────────────────────────────
  let panelOpen  = false;
  let messages   = [];   // { role, content, time, image? }
  let input      = '';
  let loading    = false;
  let messagesEl;
  let hasUnread  = false;
  let attachedImage = null; // { base64, mimeType, preview }
  let _toolStatus = ''; // shown while AI is calling tools

  // Photo-log review card state. When the AI calls propose_quick_calories,
  // its sanitized payload lands here and the chat renders an FDA-style
  // Nutrition Facts card below the most recent assistant message with
  // Add to Diary / Discard actions. The user explicitly commits the write;
  // the AI never auto-logs from a photo. Set to null when no proposal is
  // pending or after the user has taken an action.
  // Pending propose_quick_calories review card. Replaced wholesale each
  // time the tool fires; user commits via the card's Add to Diary button.
  let _pendingProposal = null;     // { name, meal, date, serving_grams, serving_size, nutrition }
  let _proposalCommitted = false;
  let _proposalCommittedKcal = 0;
  // Pending propose_food review card. Same shape rules — replaces any
  // prior pending food card. Commit path is one of:
  //   _commitFoodCatalogOnly  — reuse/create food row, no diary write
  //   _commitFoodAndLog       — reuse/create food row AND log it to diary
  let _pendingFoodProposal = null; // { name, brand, portion, unit, nutrition, notes }
  let _foodProposalCommitted = false;
  let _foodProposalCommittedKind = '';   // 'catalog' | 'logged' | 'diary'
  // null = Don't Log. The card starts there: saving a food must never
  // quietly pick a meal for a diary entry nobody asked for.
  let _foodProposalCommittedMealIdx = null;
  // Pending propose_meal review card: a saved Meal or Recipe proposal.
  let _pendingMealProposal = null;
  let _mealProposalCommitted = false;
  let _mealProposalSaving = false;
  let _mealProposalCommittedKind = ''; // 'catalog' | 'logged'
  let _mealProposalCommittedMealIdx = null;

  // Whether AI config is locked via env vars (proxy mode). Derived from
  // the global envLocks store (populated by App.svelte's startup fetch
  // with the Bearer token attached). Local fetch was removed because it
  // didn't carry the auth header on native server mode and 401'd, leaving
  // aiEnvLocked=false and the chat trying to use an empty local API key.
  $: aiEnvLocked = !!$envLocks.ai;

  // Settings — refreshed each time panel opens
  let assistantName = 'Trace';
  let apiKey        = '';

  $: if (panelOpen) {
    hasUnread     = false;
    // Mark current message count as seen so remounts don't show false unread dot
    try { localStorage.setItem('nt:chatSeenCount', String(messages.length)); } catch {}
    assistantName = $aiAssistantName;
    apiKey        = $aiApiKey;
    tick().then(() => _scrollBottom(true));
  }

  onMount(async () => {
    // Load history from server; fall back to localStorage for offline / migration
    try {
      const rows = await NtApi.get('/api/ai/history');
      if (rows.length) {
        messages = rows.map(r => ({ role: r.role, content: r.content, time: _fmtCreatedAt(r.created_at) }));
        // Sync seen count so remounts don't show false unread dot
        const seenCount = parseInt(localStorage.getItem('nt:chatSeenCount') || '0');
        if (messages.length <= seenCount) hasUnread = false;
        localStorage.removeItem('wl:aiChatHistory'); // clear migrated local copy
      } else {
        const saved = localStorage.getItem('wl:aiChatHistory');
        if (saved) {
          const local = JSON.parse(saved);
          if (local.length) {
            // Migrate localStorage messages to server
            messages = local;
            for (const m of local) {
              await NtApi.post('/api/ai/history', { role: m.role, content: m.content }).catch(() => {});
            }
            localStorage.removeItem('wl:aiChatHistory');
          }
        }
      }
    } catch {
      try {
        const saved = localStorage.getItem('wl:aiChatHistory');
        if (saved) messages = JSON.parse(saved);
      } catch {}
    }
    // env-lock state is now derived from the global envLocks store via the
    // reactive declaration above. App.svelte populates that on startup
    // with the Bearer token attached, so it works on native server mode
    // too. No local fetch needed.

    // Unit conversion for tool results — convert before AI sees the data
    function _convertWellnessUnits(data) {
      const distUnit = DB.getSetting('distUnit', 'km');
      const weightUnit = DB.getSetting('weightUnit', 'lb');
      const tempUnit = DB.getSetting('tempUnit', 'F');
      const converted = {};
      for (const [date, metrics] of Object.entries(data)) {
        const m = { ...metrics };
        // Distance: km → mi
        if (m.distance_km != null && distUnit === 'mi') {
          m.distance_mi = Math.round(m.distance_km * 0.621371 * 100) / 100;
          delete m.distance_km;
        }
        // Weight: kg → lb
        if (m.weight_kg != null && weightUnit === 'lb') {
          m.weight_lb = Math.round(m.weight_kg * 2.20462 * 10) / 10;
          delete m.weight_kg;
        }
        if (m.muscle_mass_kg != null && weightUnit === 'lb') {
          m.muscle_mass_lb = Math.round(m.muscle_mass_kg * 2.20462 * 10) / 10;
          delete m.muscle_mass_kg;
        }
        if (m.bone_mass_kg != null && weightUnit === 'lb') {
          m.bone_mass_lb = Math.round(m.bone_mass_kg * 2.20462 * 100) / 100;
          delete m.bone_mass_kg;
        }
        if (m.lean_mass_kg != null && weightUnit === 'lb') {
          m.lean_mass_lb = Math.round(m.lean_mass_kg * 2.20462 * 10) / 10;
          delete m.lean_mass_kg;
        }
        if (m.fat_mass_kg != null && weightUnit === 'lb') {
          m.fat_mass_lb = Math.round(m.fat_mass_kg * 2.20462 * 10) / 10;
          delete m.fat_mass_kg;
        }
        // Skin temp: °C → °F
        if (m.skin_temp_variation != null && tempUnit === 'F') {
          m.skin_temp_variation = Math.round(m.skin_temp_variation * 9 / 5 * 100) / 100;
        }
        converted[date] = m;
      }
      return converted;
    }

    // Register tool handler for AI function calling
    setToolHandler(async (name, args) => {
      switch (name) {
        case 'get_wellness_data': {
          let raw;
          if (isNative) {
            try {
              const { dbGetWellnessGrouped } = await import('../../lib/db-native.js');
              raw = await dbGetWellnessGrouped(args.from, args.to, null);
            } catch { raw = {}; }
          }
          if (!raw) {
            const [fitbit, garmin] = await Promise.allSettled([
              NtApi.get(`/api/wellness/fitbit/data?from=${args.from}&to=${args.to}`),
              NtApi.get(`/api/wellness/garmin/data?from=${args.from}&to=${args.to}`),
            ]);
            const fb = fitbit.status === 'fulfilled' ? fitbit.value : {};
            const gm = garmin.status === 'fulfilled' ? garmin.value : {};
            raw = {};
            for (const [d, v] of Object.entries(gm)) raw[d] = { ...v };
            for (const [d, v] of Object.entries(fb)) raw[d] = { ...(raw[d] || {}), ...v };
          }
          // Convert units to user preferences before sending to AI
          return _convertWellnessUnits(raw);
        }
        case 'get_body_composition': {
          try {
            const data = await NtApi.get(`/api/wellness/withings/data?from=${args.from}&to=${args.to}`);
            return _convertWellnessUnits(data);
          } catch { return {}; }
        }
        case 'get_diary': {
          try {
            const entry = await NtApi.getDiaryDate(args.date);
            // Manual activity is its own table — fetch alongside the diary
            // row so the AI sees the full picture for the day, not just food.
            const activities = await NtApi.getActivity(args.date).catch(() => []);
            const hasItems = entry?.items?.length > 0;
            const notes = (entry?.notes || '').trim();
            const totals = hasItems ? Nutrition.sum(entry.items.map(i => Nutrition.calculate(i))) : {};
            const names = mealNames.get();
            const meals = {};
            if (hasItems) {
              for (const it of entry.items) {
                const mIdx = it.meal ?? 0;
                const mName = names[mIdx] || `Meal ${mIdx + 1}`;
                const row = {
                  name: it.name, portion: it.portion, unit: it.unit, quantity: it.quantity,
                  calories: Math.round((it.nutrition?.calories || 0) * (it.quantity || 1)),
                  uuid: it.uuid,
                  type: it.type === 'quick_calories' ? 'quick_calories' : 'food',
                };
                if (it.brand) row.brand = it.brand;
                if (typeof it.notes === 'string' && it.notes.trim()) row.notes = it.notes.trim();
                (meals[mName] = meals[mName] || []).push(row);
              }
            }
            // Body-stats values are stored tagged with the unit at write
            // time. Convert into the user's current display unit + add the
            // unit hint so the AI doesn't misread "180" as kg/cm.
            const wu = DB.getSetting('weightUnit', 'lb');
            const lu = DB.getSetting('lengthUnit', 'in');
            const rawBs = entry?.body_stats || entry?.bodyStats || {};
            const bodyStats = {};
            if (rawBs.weight != null && rawBs.weight !== '') {
              bodyStats.weight = readBodyStat(rawBs, 'weight', wu, lu);
              bodyStats.weight_unit = wu;
            }
            if (rawBs.body_fat   != null && rawBs.body_fat   !== '') bodyStats.body_fat_pct   = Number(rawBs.body_fat);
            if (rawBs.body_water != null && rawBs.body_water !== '') bodyStats.body_water_pct = Number(rawBs.body_water);
            for (const k of LENGTH_KEYS) {
              if (rawBs[k] != null && rawBs[k] !== '') bodyStats[k] = readBodyStat(rawBs, k, wu, lu);
            }
            if (LENGTH_KEYS.some(k => k in bodyStats)) bodyStats.length_unit = lu;
            const result = {
              date: args.date, meals,
              totals: hasItems ? { calories: Math.round(totals.calories || 0), protein: Math.round(totals.proteins || 0), carbs: Math.round(totals.carbohydrates || 0), fat: Math.round(totals.fat || 0) } : null,
              body_stats: bodyStats,
              water_ml: (entry?.water || []).reduce((s, l) => s + (l.amount || 0), 0),
            };
            if (notes) result.day_notes = notes;
            if (Array.isArray(activities) && activities.length) {
              result.activities = activities.map(a => ({
                name: a.name,
                kcal: a.kcal,
                duration_min: a.duration_min,
                distance: a.distance,
                source: a.source,
              }));
            }
            return result;
          } catch { return { date: args.date, error: 'Could not load diary' }; }
        }
        case 'get_meals': {
          try {
            const [rawMeals, rawRecipes] = await Promise.all([
              NtApi.getMeals().catch(() => []),
              NtApi.getRecipes().catch(() => []),
            ]);
            const shape = (m, kind) => {
              const rawItems = Array.isArray(m.items) ? m.items : [];
              const items = rawItems.map(it => {
                const r = { name: it.name, portion: it.portion, unit: it.unit, quantity: it.quantity };
                if (it.brand) r.brand = it.brand;
                if (typeof it.notes === 'string' && it.notes.trim()) r.notes = it.notes.trim();
                return r;
              });
              // m.nutrition is authoritative (per serving for recipes, the
              // whole set for meals). Fall back to the ingredient rows only
              // for legacy rows that have no saved totals.
              const totals = m.nutrition && typeof m.nutrition === 'object' && Object.keys(m.nutrition).length
                ? Nutrition.calculate({ nutrition: m.nutrition, quantity: 1 })
                : Nutrition.sum(rawItems.map(i => Nutrition.calculate(i)));
              const out = {
                id: m.id, name: m.name, kind,
                item_count: items.length,
                calories: Math.round(totals.calories || 0),
                protein_g: Math.round(totals.proteins || 0),
                carbs_g: Math.round(totals.carbohydrates || 0),
                fat_g: Math.round(totals.fat || 0),
                items,
              };
              if (typeof m.notes === 'string' && m.notes.trim()) out.notes = m.notes.trim();
              return out;
            };
            const q = foldText(args.query).trim();
            let list = [
              ...rawMeals.map(m => shape(m, 'meal')),
              ...rawRecipes.map(m => shape(m, 'recipe')),
            ];
            if (q) list = list.filter(m => foldText(m.name).includes(q));
            return { count: list.length, meals: list.slice(0, 50) };
          } catch { return { error: 'Could not load meals library' }; }
        }
        case 'get_workouts': {
          let workouts;
          if (isNative) {
            try {
              const { dbGetWorkouts } = await import('../../lib/db-native.js');
              workouts = await dbGetWorkouts(args.from, args.to);
            } catch {}
          }
          if (!workouts) {
            try { workouts = await NtApi.get(`/api/wellness/fitbit/workouts?from=${args.from}&to=${args.to}`); }
            catch { workouts = []; }
          }
          // Convert distance to user's preferred unit
          const distUnit = DB.getSetting('distUnit', 'km');
          if (distUnit === 'mi') {
            for (const w of workouts) {
              if (w.distance_km != null) {
                w.distance_mi = Math.round(w.distance_km * 0.621371 * 100) / 100;
                delete w.distance_km;
              }
            }
          }
          return workouts;
        }
        case 'get_goals': {
          const g = goals.get();
          return g || {};
        }
        case 'get_diary_averages': {
          try {
            // Cap at 3650 days (10 years) as a guardrail against the AI
            // hallucinating an absurd number; with the bulk-fetch path below
            // the cost is bounded by actual diary size regardless of the
            // `days` argument, so any realistic NT user is covered. Was 90
            // pre-rc.38 which silently truncated long-history users (issue #44:
            // user imported 700+ days from MyFitnessPal, get_diary_averages
            // for 180/365 was returning days_logged=90 because of this cap).
            const numDays = Math.min(Math.max(parseInt(args.days) || 28, 1), 3650);
            // Build the date window: the previous numDays days, excluding today.
            const dates = new Set();
            for (let i = numDays; i >= 1; i--) {
              const d = new Date(); d.setDate(d.getDate() - i);
              dates.add(d.toISOString().slice(0, 10));
            }
            // Single bulk fetch instead of N per-date round trips. The server
            // returns every diary row for this user; we filter client-side.
            // For a 365-day query this is ONE HTTP call instead of 365 —
            // critical on Android server-connected mode.
            const allEntries = await NtApi.getAllDiary().catch(() => []);
            const sums    = { calories: 0, proteins: 0, carbohydrates: 0, fat: 0, water_ml: 0 };
            let daysLogged = 0;
            let firstWeight = null, lastWeight = null;
            const matching = (allEntries || []).filter(e => dates.has(e.date)).sort((a, b) => a.date.localeCompare(b.date));
            for (const entry of matching) {
              if (entry?.items?.length) {
                daysLogged++;
                const tot = Nutrition.sum(entry.items.map(i => Nutrition.calculate(i)));
                sums.calories       += tot.calories       || 0;
                sums.proteins       += tot.proteins       || 0;
                sums.carbohydrates  += tot.carbohydrates  || 0;
                sums.fat            += tot.fat            || 0;
                sums.water_ml       += (entry.water || []).reduce((s, l) => s + (l.amount || 0), 0);
                const bs = entry.body_stats || entry.bodyStats || {};
                // Force conversion to kg so diff arithmetic is unit-stable
                // even when the user toggled their display unit mid-period.
                const w  = readBodyStat(bs, 'weight', 'kg', 'in');
                if (w != null) { if (firstWeight == null) firstWeight = { date: entry.date, value: w }; lastWeight = { date: entry.date, value: w }; }
              }
            }
            if (daysLogged === 0) return { error: 'No diary data found for this period.' };
            const avg = k => Math.round(sums[k] / daysLogged);
            const result = {
              period_days: numDays,
              days_logged: daysLogged,
              consistency_pct: Math.round(daysLogged / numDays * 100),
              averages: {
                calories: avg('calories'),
                protein_g: avg('proteins'),
                carbs_g: avg('carbohydrates'),
                fat_g: avg('fat'),
                water_ml: avg('water_ml'),
              },
            };
            if (firstWeight && lastWeight && firstWeight.date !== lastWeight.date) {
              const _wu = DB.getSetting('weightUnit', 'lb');
              const diff = lastWeight.value - firstWeight.value;
              result.weight_change = {
                from_date: firstWeight.date,
                to_date: lastWeight.date,
                change_kg: Math.round(diff * 100) / 100,
                change_lbs: Math.round(diff * 2.20462 * 100) / 100,
                direction: diff < -0.1 ? 'down' : diff > 0.1 ? 'up' : 'stable',
              };
            }
            return result;
          } catch { return { error: 'Could not compute diary averages.' }; }
        }
        case 'get_logging_streak': {
          // Streak walk: from today (or yesterday if today not yet logged)
          // backward, counting consecutive days with ANY meaningful diary
          // content (food items OR water OR body stats OR notes), stopping
          // at the first gap. "Logging" matches the user's mental model of
          // "I opened the diary and recorded something" — earlier versions
          // only counted food items, which under-counted users who logged
          // water/weight/notes on days they didn't eat-log.
          //
          // Open-ended by design — cost is bounded by actual streak length,
          // not by user input. Single bulk diary fetch + Set lookup so even
          // a multi-year streak runs in ms.
          //
          // Diary keys are LOCAL-date strings (per localDateStr / how the
          // diary stores entries). Walk uses local-date formatting so that
          // users in UTC+12 / UTC-12 timezones don't get a one-day skew that
          // breaks the streak after step 1.
          //
          // Uses _aiFetchAllDiary so Android server-connected bypasses the
          // possibly-stale local SQLite cache and gets authoritative server
          // data — same reasoning as get_diary_averages.
          try {
            const all = await _aiFetchAllDiary();
            const hasContent = e => (e?.items?.length > 0)
              || (e?.water?.length > 0)
              || (e?.body_stats && Object.keys(e.body_stats).length > 0)
              || (e?.bodyStats && Object.keys(e.bodyStats).length > 0)
              || (typeof e?.notes === 'string' && e.notes.trim().length > 0);
            const logged = new Set((all || []).filter(hasContent).map(e => e.date));
            const today = localDateStr();
            // Don't penalize an ongoing day: if today isn't logged yet, walk
            // from yesterday. This matches every streak UX users expect
            // (Duolingo, Snapchat, etc.).
            const todayLogged = logged.has(today);
            const cursor = new Date();              // now (local)
            cursor.setHours(12, 0, 0, 0);            // anchor at noon so DST shifts can't push us off-day
            if (!todayLogged) cursor.setDate(cursor.getDate() - 1);
            let streak = 0;
            let streakStart = null;
            let streakEnd = null;
            const SANITY_CAP = 100000;   // > 270 years; only here to defeat clock pathologies
            while (streak < SANITY_CAP) {
              const ds = localDateStr(cursor);
              if (!logged.has(ds)) break;
              if (streakEnd == null) streakEnd = ds;
              streakStart = ds;
              streak++;
              cursor.setDate(cursor.getDate() - 1);
            }
            return {
              streak_days: streak,
              streak_start: streakStart,    // null when streak_days === 0
              streak_end: streakEnd,        // null when streak_days === 0
              today_logged: todayLogged,
              // Diagnostic context so the AI can sanity-check its answer
              // against the user's mental model (and we can debug if the
              // number disagrees with the diary they're looking at).
              total_logged_days_in_history: logged.size,
              earliest_logged_date: [...logged].sort()[0] || null,
              latest_logged_date: [...logged].sort().slice(-1)[0] || null,
            };
          } catch (e) { return { error: 'Could not compute streak: ' + (e?.message || String(e)) }; }
        }
        case 'get_fasting_history': {
          try {
            const days = Math.min(365, Math.max(1, parseInt(args.days) || 30));
            const { fastingStats } = await import('../../stores/fasting.js');
            const history = await NtApi.get(`/api/fasts?limit=${days}`).catch(() => []);
            const active  = await NtApi.get('/api/fasts/active').catch(() => null);
            const stats   = fastingStats(history, active && active.id ? active : null);
            return {
              active_fast: active && active.id ? {
                start_at: active.start_at,
                goal_hours: active.goal_hours,
                elapsed_hours: Math.round((Date.now() - new Date(active.start_at).getTime()) / 360000) / 10,
              } : null,
              stats,
              history: history.map(f => ({
                start_at: f.start_at,
                end_at: f.end_at,
                duration_hours: f.end_at ? Math.round((new Date(f.end_at) - new Date(f.start_at)) / 360000) / 10 : null,
                goal_hours: f.goal_hours,
                met_goal: f.end_at ? (new Date(f.end_at) - new Date(f.start_at)) / 3600000 >= (f.goal_hours || 16) : null,
              })),
            };
          } catch { return { error: 'Could not load fasting history.' }; }
        }
        case 'get_adaptive_tdee': {
          try {
            const r = await NtApi.get('/api/goals/adaptive-tdee');
            return r || { ready: false };
          } catch { return { ready: false, error: 'Could not load adaptive TDEE.' }; }
        }
        case 'get_activity_log': {
          try {
            const from = args.from, to = args.to;
            if (!from || !to) return { error: 'from and to dates required' };
            const list = await NtApi.getActivityRange(from, to);
            return Array.isArray(list) ? list : [];
          } catch { return []; }
        }
        case 'add_activity_entry': {
          // Permission + capability gates
          const showActivity   = DB.getSetting('diaryShowActivity', false);
          const autoEstimate   = DB.getSetting('activityAutoEstimate', false);
          if (!showActivity) {
            return { error: 'Activity logging is disabled. Ask the user to enable Settings → Diary → Show activity section, then retry.' };
          }
          const name = String(args?.name || '').trim();
          if (!name) return { error: 'Activity name required.' };
          let kcal = args?.kcal != null ? Math.max(0, Math.round(Number(args.kcal))) : 0;
          const ALLOWED_AI_SOURCES = new Set(['ai_estimated', 'user_stated', 'compendium', 'manual_form']);
          const source = ALLOWED_AI_SOURCES.has(args?.source) ? args.source : 'manual_form';
          // #77: AI can now attach MET when it maps the activity to a canonical
          // compendium entry, and can save templates when the user asks.
          const metVal = (args?.met != null && Number.isFinite(Number(args.met)))
            ? Math.max(0, Math.min(25, Number(args.met))) : null;
          const isTemplate = !!args?.is_template;
          // If AI is trying to estimate without a number, gate on autoEstimate + profile
          if (!kcal && source === 'ai_estimated') {
            if (!autoEstimate) {
              return { error: 'No calorie estimate is enabled. Ask the user for a calorie number, or estimate it from their weight, the activity MET and duration and pass kcal explicitly.' };
            }
            const w = Number(DB.getSetting('weight_kg', 0));
            const h = Number(DB.getSetting('height_cm', 0));
            const dob = DB.getSetting('dob', '');
            const sex = DB.getSetting('gender', '');
            if (!w || !h || !dob || !sex) {
              return { error: 'Cannot estimate — missing body profile fields. Ask the user to fill in weight, height, date of birth, and sex on their profile, or supply a calorie number directly.' };
            }
            // Caller (the AI) is expected to compute kcal itself given duration_min and an
            // appropriate MET, then pass it back as kcal. We refuse to log a 0 here.
            return { error: 'Estimation needs a non-zero kcal value. Compute kcal from duration + MET × body weight and call again with kcal set.' };
          }
          if (!kcal) return { error: 'kcal must be a positive integer.' };
          const date = (typeof args?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)) ? args.date : localDateStr();
          try {
            const { addActivity } = await import('../../stores/activity.js');
            await addActivity({
              date, name, kcal,
              duration_min: args?.duration_min != null ? Math.max(0, Math.round(Number(args.duration_min))) : null,
              distance: typeof args?.distance === 'string' ? args.distance.trim().slice(0, 40) || null : null,
              source,
              met: metVal,
              is_template: isTemplate,
            });
            return { ok: true, date, name, kcal, source, met: metVal, is_template: isTemplate };
          } catch (e) {
            return { error: 'Failed to save activity: ' + (e?.message || String(e)) };
          }
        }
        case 'log_food': {
          const foodQuery = String(args?.food || '').trim();
          if (!foodQuery) return { error: 'food name is required.' };
          const mealIdxRaw = args?.meal;
          if (mealIdxRaw == null) return { error: 'meal index is required. Match the user\'s named meal to the YOUR MEALS list in the system prompt.' };
          if (!Number.isFinite(Number(mealIdxRaw))) return { error: 'meal must be a numeric index.' };
          const mNames = mealNames.get() || ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
          const mealIdx = Math.max(0, Math.min(mNames.length - 1, Math.round(Number(mealIdxRaw))));
          const mealName = mNames[mealIdx] || `Meal ${mealIdx + 1}`;
          const quantity = (() => {
            const q = Number(args?.quantity);
            return Number.isFinite(q) && q > 0 ? q : 1;
          })();
          const portionOverride = (() => {
            const p = Number(args?.portion);
            return Number.isFinite(p) && p > 0 ? p : null;
          })();
          const unitOverride = typeof args?.unit === 'string' && args.unit.trim() ? args.unit.trim() : null;
          const date = (typeof args?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)) ? args.date : localDateStr();
          const diaryName = _cleanDiaryName(args?.diary_name);
          const category = _cleanFoodCategory(args?.category);
          const { logFoodTool } = await import('../../lib/trace-food-log.js');
          try {
            return await logFoodTool({
              query: foodQuery, mealIdx, mealName, quantity, portionOverride,
              unitOverride, date, source: args?.source, fdcId: args?.fdc_id,
              foodId: args?.food_id, barcode: args?.barcode,
              saveToCatalog: typeof args?.save_to_catalog === 'boolean' ? args.save_to_catalog : null,
              diaryName,
              category,
              acceptIncomplete: args?.accept_incomplete === true,
            });
          } catch (e) {
            return { error: 'Failed to log food: ' + (e?.message || String(e)) };
          }
        }
        case 'search_foods': {
          const foodQuery = String(args?.food || '').trim();
          if (!foodQuery) return { error: 'food name is required.' };
          const { logFoodTool } = await import('../../lib/trace-food-log.js');
          try {
            return await logFoodTool({
              query: foodQuery, mealIdx: 0, mealName: '', quantity: 1,
              portionOverride: null, unitOverride: null, date: localDateStr(),
              source: args?.source, fdcId: args?.fdc_id,
              foodId: args?.food_id, barcode: args?.barcode,
              searchOnly: true,
            });
          } catch (e) {
            return { error: 'Failed to search food: ' + (e?.message || String(e)) };
          }
        }
        case 'log_meal': {
          const mealId = Number(args?.meal_id);
          if (!Number.isFinite(mealId)) return { error: 'meal_id must be a number.' };
          const mealIdxRaw = args?.meal;
          if (mealIdxRaw == null) return { error: 'meal index is required. Match the user\'s named meal to the YOUR MEALS list in the system prompt.' };
          if (!Number.isFinite(Number(mealIdxRaw))) return { error: 'meal must be a numeric index.' };
          const mNames = mealNames.get() || ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
          const mealIdx = Math.max(0, Math.min(mNames.length - 1, Math.round(Number(mealIdxRaw))));
          const date = (typeof args?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)) ? args.date : localDateStr();
          const q = Number(args?.quantity);
          const quantity = Number.isFinite(q) && q > 0 ? q : 1;
          const diaryName = _cleanDiaryName(args?.diary_name);
          try {
            const saved = await NtApi.getMeal(mealId);
            if (!saved) return { error: 'Saved meal or recipe not found.' };
            const { addDiaryItem } = await import('../../stores/diary.js');
            const loggedName = diaryName || saved.name;
            await addDiaryItem({
              ...saved,
              ...(diaryName && diaryName !== saved.name ? { source_name: saved.name } : {}),
              name: loggedName,
              portion: saved.portion || 100,
              unit: saved.unit || 'g',
              quantity,
            }, mealIdx, date);
            return { ok: true, meal_name: mNames[mealIdx], food_name: loggedName, meal_id: saved.id, quantity, is_recipe: !!saved.is_recipe };
          } catch (e) {
            return { error: 'Failed to log meal: ' + (e?.message || String(e)) };
          }
        }
        case 'replace_meal_with_usda': {
          const mealIdxRaw = args?.meal;
          if (mealIdxRaw == null) return { error: 'meal index is required. Match the user\'s named meal to the YOUR MEALS list in the system prompt.' };
          if (!Number.isFinite(Number(mealIdxRaw))) return { error: 'meal must be a numeric index.' };
          const mNames = mealNames.get() || ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
          const mealIdx = Math.max(0, Math.min(mNames.length - 1, Math.round(Number(mealIdxRaw))));
          const mealName = mNames[mealIdx] || `Meal ${mealIdx + 1}`;
          const date = (typeof args?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)) ? args.date : localDateStr();
          let usdaKey = '';
          try { if (usdaEnabled.get()) usdaKey = String(usdaApiKey.get() || '').trim(); } catch {}
          if (!usdaKey) return { error: 'USDA FoodData Central is not enabled or has no API key. Enable Settings → Food Sources → USDA and add the free key first.' };

          let entry;
          try { entry = await NtApi.getDiaryDate(date); } catch (e) {
            return { error: 'Could not read the diary for ' + date + ': ' + (e?.message || String(e)) };
          }
          const items = Array.isArray(entry?.items) ? entry.items : [];
          const mealItems = items.map((it, index) => ({ it, index }))
            .filter(({ it }) => Number(it?.meal ?? 0) === mealIdx && it?.type !== 'quick_calories');

          const { pickConfidentUsdaMatch, amountInUsdaUnit, scaleNutrition } = await import('../../lib/usda-match.js');
          const { USDA } = await import('../../lib/api.js');
          const { buildDiaryWritePayload, _newUuid, currentDate, loadEntry } = await import('../../stores/diary.js');
          const planned = [];
          const left = [];
          for (const { it } of mealItems) {
            const name = String(it?.name || '').trim();
            if (!name) { left.push({ name: '(unnamed)', reason: 'no name', code: 'no_name' }); continue; }
            let hits = [];
            try { hits = await USDA.searchByName(name, 1, usdaKey); } catch {}
            const picked = pickConfidentUsdaMatch(name, hits);
            if (!picked) { left.push({ name, reason: 'no confident USDA match', code: 'no_match' }); continue; }
            let match = picked;
            if (match._fdcId != null) {
              const full = await USDA.getByFdcId(String(match._fdcId), usdaKey).catch(() => null);
              if (!full) { left.push({ name, usda_name: match.name, reason: 'USDA details could not be loaded', code: 'details_unavailable' }); continue; }
              match = full;
            }
            const conv = amountInUsdaUnit(it, match);
            if (!conv) {
              const fromUnit = it.unit || 'g';
              const toUnit = match.unit || 'g';
              left.push({ name, usda_name: match.name, reason: 'amount in ' + fromUnit + ' cannot be converted to ' + toUnit, code: 'unit_mismatch', fromUnit, toUnit });
              continue;
            }
            if (!it.uuid) { left.push({ name, reason: 'missing item id', code: 'missing_id' }); continue; }
            planned.push({ old: it, match, amount: conv.amount, unit: conv.unit });
          }

          const fmtLeft = () => left.map(x => `- ${x.name}: ${x.reason}${x.usda_name ? ' (' + x.usda_name + ')' : ''}`);
          const fmtLeftDialog = () => left.map(x => {
            let reason;
            switch (x.code) {
              case 'no_name': reason = $_('ui_trace.usda_confirm.reason.no_name'); break;
              case 'no_match': reason = $_('ui_trace.usda_confirm.reason.no_match'); break;
              case 'details_unavailable': reason = $_('ui_trace.usda_confirm.reason.details_unavailable'); break;
              case 'unit_mismatch': reason = $_('ui_trace.usda_confirm.reason.unit_mismatch', { values: { from: x.fromUnit, to: x.toUnit } }); break;
              case 'missing_id': reason = $_('ui_trace.usda_confirm.reason.missing_id'); break;
              default: reason = x.reason;
            }
            const displayName = x.name + (x.usda_name ? ' (' + x.usda_name + ')' : '');
            return $_('ui_trace.usda_confirm.left_item', { values: { name: displayName, reason } });
          });
          if (!planned.length) {
            return { ok: true, date, meal: mealIdx, meal_name: mealName, replaced: [], left: fmtLeft(),
              message: 'No confident USDA matches with convertible amounts; nothing was changed.' };
          }

          const saveToCatalog = typeof args?.save_to_catalog === 'boolean' ? args.save_to_catalog : null;
          const requestedCategories = (args?.categories && typeof args.categories === 'object' && !Array.isArray(args.categories))
            ? args.categories : {};
          const categoryForMatch = p => {
            const id = String(p?.match?._fdcId || '');
            const raw = requestedCategories[p?.match?.name] ?? (id ? requestedCategories[id] : '');
            return _cleanFoodCategory(raw);
          };
          let localFoods = [];
          try { localFoods = (await NtApi.getFoods()) || []; } catch {}
          const byBarcode = new Map(localFoods.filter(f => f.barcode).map(f => [f.barcode, f]));
          const newFoods = planned.filter(p => !(p.match.barcode && byBarcode.get(p.match.barcode)));
          if (newFoods.length && saveToCatalog === null) {
            return {
              needs_catalog_choice: true,
              food_names: newFoods.map(p => p.match.name),
              count: newFoods.length,
              message: 'Nothing has been changed. Ask the user whether the new USDA foods should be saved to Foods or added to the diary only. Then call replace_meal_with_usda again with save_to_catalog: true (Foods) or false (diary only). Do not choose for the user. If saving to Foods, also include a categories map for the returned food_names.',
            };
          }
          if (newFoods.length && saveToCatalog === true) {
            const missing = newFoods.filter(p => !categoryForMatch(p));
            if (missing.length) {
              return {
                needs_categories: true,
                food_names: missing.map(p => p.match.name),
                allowed_categories: FOOD_CATEGORY_NAMES,
                message: 'Nothing has been changed. Call replace_meal_with_usda again with the same save_to_catalog=true and a categories object mapping every returned food name to one exact allowed category. Never invent category names; use "Другое" only if none fits.',
              };
            }
          }

          const kcal = m => Math.round(Number(m.nutrition?.calories) || 0);
          const catalogNote = newFoods.length
            ? (saveToCatalog
                ? $_('ui_trace.usda_confirm.catalog_note_save')
                : $_('ui_trace.usda_confirm.catalog_note_diary'))
            : '';
          const message = $_('ui_trace.usda_confirm.question', { values: { meal: mealName, date } })
            + '\n\n'
            + planned.map(p => $_('ui_trace.usda_confirm.line', { values: {
                old: p.old.name,
                new: p.match.name,
                type: p.match.dataType || $_('ui_trace.usda_confirm.unknown_type'),
                kcal: kcal(p.match),
                unit: p.match.unit || 'g',
                amount: p.amount,
                amountUnit: p.unit,
              } })).join('\n')
            + (left.length ? '\n\n' + $_('ui_trace.usda_confirm.left_unchanged', { values: { items: fmtLeftDialog().join('\n') } }) : '')
            + (catalogNote ? '\n\n' + catalogNote : '');
          const confirmed = await confirmDialog({ title: $_('ui_trace.usda_confirm.title'), message,
            confirmText: $_('ui_trace.usda_confirm.replace'), cancelText: $_('common.cancel'), dangerous: true });
          if (!confirmed) return { cancelled: true, date, meal: mealIdx, meal_name: mealName };

          try {
            const newItems = [];
            const replaced = [];
            for (const p of planned) {
              let saved = p.match.barcode ? byBarcode.get(p.match.barcode) : null;
              if (!saved && saveToCatalog) {
                const category = categoryForMatch(p);
                if (!category) {
                  return { error: 'Category is required for every new USDA food saved to Foods. Pass categories keyed by food_names with one exact built-in category each.' };
                }
                saved = await NtApi.createFood({ ...p.match, category, created_at: new Date().toISOString() });
                if (saved?.barcode) byBarcode.set(saved.barcode, saved);
              }
              let base = saved;
              if (!base) {
                const { id: _id, server_id: _server_id, ...oneOff } = p.match;
                base = oneOff;
              }
              newItems.push({
                ...base, portion: p.amount, unit: p.unit, quantity: 1, uuid: _newUuid(),
                // Diary math multiplies the stored per-serving nutrition by
                // quantity only. Scale the USDA per-100 food to the amount
                // actually eaten before the item is written.
                nutrition: scaleNutrition(p.match.nutrition, p.amount / (Number(p.match.portion) || 100)),
                meal: mealIdx, addedAt: new Date().toISOString(),
                food_server_id: typeof base.id === 'number' ? base.id : null,
              });
              replaced.push({ from: p.old.name, to: p.match.name, fdc_id: p.match._fdcId || null,
                data_type: p.match.dataType || null, amount: p.amount, unit: p.unit });
            }
            const removed = new Set(planned.map(p => p.old.uuid));
            const payload = buildDiaryWritePayload({
              items: [...items.filter(it => !removed.has(it.uuid)), ...newItems],
              body_stats: entry.body_stats || entry.bodyStats || {},
              water: Array.isArray(entry.water) ? entry.water : [],
              notes: typeof entry.notes === 'string' ? entry.notes : '',
              deleted_uuids: { items: [...removed], water: [] },
            });
            await NtApi.saveDiaryDate(date, payload);
            let viewDate = null; currentDate.subscribe(v => viewDate = v)();
            if (viewDate === date) await loadEntry(date);
            return { ok: true, date, meal: mealIdx, meal_name: mealName, replaced, left: fmtLeft() };
          } catch (e) {
            return { error: 'Failed to replace the meal from USDA: ' + (e?.message || String(e)) };
          }
        }
        case 'delete_diary_item': {
          const uuid = String(args?.uuid || '').trim();
          if (!uuid) return { error: 'uuid is required. Read the item uuid from get_diary.' };
          const date = (typeof args?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)) ? args.date : localDateStr();
          const { deleteDiaryItemTool } = await import('../../lib/trace-diary-edit.js');
          try {
            return await deleteDiaryItemTool({ uuid, date });
          } catch (e) {
            return { error: 'Failed to delete the diary item: ' + (e?.message || String(e)) };
          }
        }
        case 'edit_diary_item': {
          const uuid = String(args?.uuid || '').trim();
          if (!uuid) return { error: 'uuid is required. Read the item uuid from get_diary.' };
          const date = (typeof args?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)) ? args.date : localDateStr();
          const fields = {};
          for (const key of ['name', 'portion', 'unit', 'quantity', 'meal', 'notes', 'calories']) {
            if (args?.[key] !== undefined) fields[key] = args[key];
          }
          if (!Object.keys(fields).length) return { error: 'Provide at least one field to change: name, portion, unit, quantity, meal, notes or calories.' };
          const { editDiaryItemTool } = await import('../../lib/trace-diary-edit.js');
          try {
            return await editDiaryItemTool({ uuid, date, ...fields });
          } catch (e) {
            return { error: 'Failed to edit the diary item: ' + (e?.message || String(e)) };
          }
        }
        case 'log_quick_calories': {
          // Permission gate — same shape as add_activity_entry: feature must
          // be on before the AI can log. Default is ON so this rarely trips
          // for normal users; explicit opt-out users get a clear error.
          const enabled = DB.getSetting('showQuickCalories', true);
          if (!enabled) {
            return { error: 'Quick Calories logging is disabled. The user must turn on Settings → Diary → Show Quick Calories Button before you can log a quick entry.' };
          }
          const kcal = args?.kcal != null ? Math.max(0, Math.round(Number(args.kcal))) : 0;
          if (!kcal) return { error: 'kcal must be a positive integer.' };
          const mealIdx = args?.meal != null ? Math.max(0, Math.min(3, Math.round(Number(args.meal)))) : 3;
          const name = typeof args?.name === 'string' ? args.name.trim().slice(0, 60) : '';
          const date = (typeof args?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)) ? args.date : localDateStr();
          // Optional macros from MFP-style asks. Only pass values that were
          // explicitly supplied; the store helper drops any non-positive
          // value so blank/zero stays blank in the diary item.
          const optMacro = v => {
            if (v == null) return undefined;
            const n = Number(v);
            return Number.isFinite(n) && n > 0 ? n : undefined;
          };
          const proteins      = optMacro(args?.protein_g);
          const carbohydrates = optMacro(args?.carbs_g);
          const fat           = optMacro(args?.fat_g);
          try {
            const { addQuickCalories } = await import('../../stores/diary.js');
            await addQuickCalories({ kcal, name, meal: mealIdx, date, proteins, carbohydrates, fat });
            return { ok: true, date, meal: mealIdx, kcal, name: name || 'Quick Calories', protein_g: proteins ?? null, carbs_g: carbohydrates ?? null, fat_g: fat ?? null };
          } catch (e) {
            return { error: 'Failed to log quick calories: ' + (e?.message || String(e)) };
          }
        }
        case 'propose_quick_calories': {
          // Does NOT write to the diary — returns a structured payload
          // the client renders as an editable Nutrition Facts card.
          // Same permission gate as log_quick_calories so the AI can't
          // dangle a "review" card for a user who has Quick Calories
          // off; tell it to fix Settings first.
          const enabled = DB.getSetting('showQuickCalories', true);
          if (!enabled) {
            return { error: 'Quick Calories logging is disabled. The user must turn on Settings → Diary → Show Quick Calories Button before you can propose a quick entry.' };
          }
          const nutrition = (args?.nutrition && typeof args.nutrition === 'object') ? args.nutrition : null;
          if (!nutrition || !Number.isFinite(Number(nutrition.calories)) || Number(nutrition.calories) <= 0) {
            return { error: 'nutrition.calories must be a positive number.' };
          }
          const mealIdx = args?.meal != null ? Math.max(0, Math.min(3, Math.round(Number(args.meal)))) : 3;
          const name = (typeof args?.name === 'string' ? args.name.trim().slice(0, 60) : '') || 'Quick Calories';
          const date = (typeof args?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date)) ? args.date : localDateStr();
          const servingSize  = typeof args?.serving_size === 'string' ? args.serving_size.trim().slice(0, 80) : '';
          const sgRaw = Number(args?.serving_grams);
          const servingGrams = Number.isFinite(sgRaw) && sgRaw > 0 ? Math.round(sgRaw) : null;
          // Sanitize the nutrition payload: keep only numeric, non-negative
          // values keyed by known nutriment IDs. Strips garbage / hallucinated
          // keys so the rendered card stays clean.
          const knownIds = new Set(NUTRIMENTS.map(n => n.id));
          const clean = {};
          for (const [k, v] of Object.entries(nutrition)) {
            if (!knownIds.has(k)) continue;
            const n = Number(v);
            if (Number.isFinite(n) && n >= 0) clean[k] = Math.round(n * 10) / 10;
          }
          const payload = {
            name, meal: mealIdx, date,
            serving_grams: servingGrams,
            serving_size:  servingSize,
            nutrition: clean,
          };
          _pendingProposal = payload;
          _proposalCommitted = false;
          _proposalCommittedKcal = 0;
          // Clear any in-flight food proposal — two cards stacked in one
          // turn would be confusing.
          _pendingFoodProposal = null;
          _pendingMealProposal = null;
          _mealProposalCommitted = false;
          _mealProposalCommittedKind = '';
          _mealProposalCommittedMealIdx = null;
          return { ok: true, kind: 'quick_calories_proposal', ...payload };
        }
        case 'propose_food': {
          // Does NOT create a food, does NOT log to diary. Surfaces a
          // review card with three exits: Discard / Save to Catalog /
          // Save & Log to Diary. The card lets the user pick the meal at
          // commit time if they choose the log path.
          const nutrition = (args?.nutrition && typeof args.nutrition === 'object') ? args.nutrition : null;
          if (!nutrition || !Number.isFinite(Number(nutrition.calories)) || Number(nutrition.calories) <= 0) {
            return { error: 'nutrition.calories must be a positive number.' };
          }
          const name  = typeof args?.name === 'string' ? args.name.trim().slice(0, 60) : '';
          if (!name) return { error: 'name is required and must be a non-empty string.' };
          const brand = typeof args?.brand === 'string' ? args.brand.trim().slice(0, 60) : '';
          const portionRaw = Number(args?.portion);
          const portion = Number.isFinite(portionRaw) && portionRaw > 0 ? Math.round(portionRaw) : 100;
          const unit  = (typeof args?.unit === 'string' && args.unit.trim()) ? args.unit.trim().slice(0, 16) : 'g';
          const servingRaw = Number(args?.serving_grams);
          const serving_grams = Number.isFinite(servingRaw) && servingRaw > 0 ? Math.round(servingRaw * 10) / 10 : null;
          const notes    = typeof args?.notes === 'string' ? args.notes.trim().slice(0, 120) : '';
          const category = _cleanFoodCategory(args?.category);
          if (!category) {
            return {
              error: 'category is required for a new Foods library item. Pass one exact category from: '
                + FOOD_CATEGORY_LIST + '. Do not leave it blank or invent a category.',
            };
          }
          const knownIds = new Set(NUTRIMENTS.map(n => n.id));
          const clean = {};
          for (const [k, v] of Object.entries(nutrition)) {
            if (!knownIds.has(k)) continue;
            const n = Number(v);
            if (Number.isFinite(n) && n >= 0) clean[k] = Math.round(n * 10) / 10;
          }
          const missingOmega = missingOmegaFields({ name, brand, notes, nutrition: clean });
          if (missingOmega.length) {
            return {
              error: `The product text mentions omega-3 fatty acids, but nutrition is missing ${missingOmega.join(', ')}. `
                + 'Include the combined EPA+DHA amount in nutrition["epa-dha"] in mg (sum EPA and DHA when listed separately) '
                + 'and ALA in nutrition["ala"] in mg. Never put these amounts only in the name or notes.',
            };
          }
          const payload = { name, brand, category, portion, unit, nutrition: clean, notes, ...(serving_grams != null ? { serving_grams } : {}) };
          _pendingFoodProposal = payload;
          _foodProposalCommitted = false;
          _foodProposalCommittedKind = '';
          _foodProposalCommittedMealIdx = null;
          _pendingProposal = null;
          _pendingMealProposal = null;
          _mealProposalCommitted = false;
          _mealProposalCommittedKind = '';
          _mealProposalCommittedMealIdx = null;
          return { ok: true, kind: 'food_proposal', ...payload };
        }
        case 'propose_meal': {
          // Does NOT create a Meal or Recipe. The review card below commits
          // via saveMealProposal() only after the user taps Save.
          if (_pendingMealProposal && !_mealProposalCommitted) {
            return {
              error: 'A Meal/Recipe review card is already awaiting the user. '
                + 'Ask them to tap Save, Save & Log, or Discard on that card; do not create another one.',
            };
          }
          let foods = [];
          try { foods = await NtApi.getFoods(); } catch { /* custom ingredients still work */ }
          const { prepareMealProposal } = await import('../../lib/trace-meal-proposal.js');
          const built = prepareMealProposal(args || {}, foods);
          if (built.error) return { error: built.error };
          _pendingMealProposal = built.proposal;
          _mealProposalCommitted = false;
          _mealProposalSaving = false;
          _mealProposalCommittedKind = '';
          _mealProposalCommittedMealIdx = null;
          _pendingFoodProposal = null;
          _pendingProposal = null;
          return {
            ok: true,
            kind: 'meal_proposal',
            library_kind: built.proposal.kind,
            name: built.proposal.name,
            category: built.proposal.category,
            servings: built.proposal.servings,
            calories: Math.round(Number(built.proposal.nutrition.calories) || 0),
            items_count: built.proposal.items.length,
            message: 'The review card is shown, not saved. The user must tap Save in Meals/Recipes; do not claim it was saved.',
          };
        }
        case 'delete_library_item': {
          try {
            const { deleteLibraryItemTool } = await import('../../lib/trace-library.js');
            return await deleteLibraryItemTool({ item_type: args?.item_type, id: args?.id });
          } catch (e) {
            return { error: 'Failed to delete the library item: ' + (e?.message || String(e)) };
          }
        }
        default:
          return { error: `Unknown tool: ${name}` };
      }
    });

    // ── Cross-device chat sync ──────────────────────────────────────────────
    // 1. nt:chat-updated — fired by native sync engine after pull, carries new rows
    // 2. nt:sync-complete — safety net; full refetch catches deletes or missed rows
    // 3. visibilitychange — PWA refetches when the tab regains focus
    window.addEventListener('nt:chat-updated',  _onChatUpdated);
    window.addEventListener('nt:sync-complete', _refetchChatHistory);
    document.addEventListener('visibilitychange', _onVisible);
  });

  onDestroy(() => {
    window.removeEventListener('nt:chat-updated',  _onChatUpdated);
    window.removeEventListener('nt:sync-complete', _refetchChatHistory);
    document.removeEventListener('visibilitychange', _onVisible);
  });

  // Bento cells request the chat panel and hold-to-dictate gestures through
  // these stores. Trace itself stays mounted once in App.svelte.
  let _lastTraceHold = null;
  onMount(() => {
    const unsubPanel = tracePanelRequest.subscribe(n => { if (n > 0) panelOpen = true; });
    const unsubHold = traceHoldRequest.subscribe(req => {
      if (!req || req === _lastTraceHold) return;
      _lastTraceHold = req;
      if (req.kind === 'start') _startRecording();
      else if (req.kind === 'stop') _stopRecording(req.commit !== false);
      else if (req.kind === 'cancel') _stopRecording(false);
      else if (req.kind === 'preview') cancelPreview = !!req.cancel;
    });
    return () => { unsubPanel(); unsubHold(); };
  });
  $: traceUnread.set(hasUnread);

  // AI tools need the FULL diary table, not just the locally-cached subset.
  // On Android server-connected, NtApi.getAllDiary() reads only the local
  // SQLite mirror (populated by the differential sync, which uses
  // updated_at >= last_pull and omits historical rows that haven't been
  // touched recently). That made get_logging_streak return short streaks
  // and get_diary_averages report under-counted days_logged even after the
  // #44 cap raise. AI tools are one-shot, can afford a direct HTTP fetch.
  async function _aiFetchAllDiary() {
    if (isNative && getServerUrl()) {
      try {
        const token = getAuthToken();
        const res = await fetch(apiUrl('/api/diary'), {
          headers: token ? { 'Authorization': `Bearer ${token}` } : {},
          credentials: 'include',
        });
        if (res.ok) return await res.json();
      } catch {}
      // Fall through to local cache on network failure so the AI can still
      // answer offline, just with the possibly-stale cached set.
    }
    return await NtApi.getAllDiary().catch(() => []);
  }

  function _onVisible() {
    if (document.visibilityState === 'visible') _refetchChatHistory();
  }

  // Merge incoming rows from sync pull; dedupe by role+content+created_at
  function _onChatUpdated(e) {
    const rows = e.detail?.messages || [];
    if (!rows.length) return;
    const seen = new Set(messages.map(m => `${m.role}|${m.content}|${m.time}`));
    const toAdd = rows
      .map(r => ({ role: r.role, content: r.content, time: _fmtCreatedAt(r.created_at) }))
      .filter(m => !seen.has(`${m.role}|${m.content}|${m.time}`));
    if (!toAdd.length) return;
    messages = [...messages, ...toAdd];
    if (!panelOpen) hasUnread = true;
    tick().then(() => _scrollBottom(true));
  }

  async function _refetchChatHistory() {
    try {
      const rows = await NtApi.get('/api/ai/history');
      if (!Array.isArray(rows)) return;
      const next = rows.map(r => ({ role: r.role, content: r.content, time: _fmtCreatedAt(r.created_at) }));
      // Only update if the list actually changed (length or last message differs)
      const changed = next.length !== messages.length
        || (next.length && messages.length && next[next.length - 1].content !== messages[messages.length - 1].content);
      if (!changed) return;
      // Compare against persisted seen count — not in-memory messages.length
      // (which resets to 0 on component remount, causing false unread dots)
      const seenCount = parseInt(localStorage.getItem('nt:chatSeenCount') || '0');
      const hasNew = next.length > seenCount;
      messages = next;
      if (hasNew && !panelOpen) hasUnread = true;
      tick().then(() => _scrollBottom(true));
    } catch {}
  }

  function _fmtCreatedAt(iso) {
    if (!iso) return fmtTime();
    const d       = new Date(iso + 'Z');
    const timeStr = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: $timeFormat !== '24h' });
    // Compare date portion in local time
    const msgDate = d.toLocaleDateString('sv-SE'); // reliable YYYY-MM-DD in local tz
    if (msgDate === localDateStr()) return timeStr;
    // Older message — prefix with date in user's preferred format
    const fmt = dateFormat.get() || 'ISO';
    const mo  = String(d.getMonth() + 1).padStart(2, '0');
    const dy  = String(d.getDate()).padStart(2, '0');
    const y   = d.getFullYear();
    const dateLabel = fmt === 'US' ? `${mo}/${dy}` : fmt === 'EU' ? `${dy}/${mo}` : `${y}-${mo}-${dy}`;
    return `${dateLabel} · ${timeStr}`;
  }

  // ── Hold-to-record (Smart Log via the Bento Trace cell) ────────────────────
  // The inline cell asks Trace to start/stop/cancel recording through the
  // traceUi store. The speech, haptics, parsing and Smart Log modal remain
  // here, mounted once with the app.
  let recordingMode = false;       // true while holding past threshold
  let cancelPreview = false;       // true if finger has slid off the button
  // Smart Log modal state — mounted globally from this component when a hold
  // recording produces parsed items. Lives here so the gesture works on every
  // page (not just Diary).
  let showSmartLog = false;
  let smartLogOpenMode = 'preParsed';
  let smartLogPreParsed = null;     // [{ item, candidates, best, source }, ...]
  let smartLogMeal = null;
  let smartLogText = '';
  let chatInputEl = null;
  let attachImageButton = null;

  async function _hapticBuzz(style = 'medium') {
    if (!isNative) return;
    try {
      const { Haptics, ImpactStyle } = await import('@capacitor/haptics');
      const map = { light: ImpactStyle.Light, medium: ImpactStyle.Medium, heavy: ImpactStyle.Heavy };
      await Haptics.impact({ style: map[style] || ImpactStyle.Medium });
    } catch {}
  }

  // ── Web Audio beep generator (gated by barcodeBeep setting) ───────────
  // Generates a short tone via the AudioContext API — no asset files needed.
  // Reuses the barcodeBeep setting since it's the same "audio confirmation"
  // category; users who muted barcode scans usually don't want voice beeps.
  let _audioCtx = null;
  function _beep(frequency, durationMs) {
    try {
      if (!DB.getSetting('barcodeBeep', true)) return;
      if (!_audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        _audioCtx = new Ctx();
      }
      const ctx = _audioCtx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = frequency;
      osc.type = 'sine';
      // Quick attack/decay envelope to avoid clicks
      const now = ctx.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.012);
      gain.gain.linearRampToValueAtTime(0, now + (durationMs / 1000));
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + (durationMs / 1000) + 0.02);
    } catch {}
  }

  // Track whether the user actually wants the transcript processed.
  // _stopRecording sets this to false on cancel; the speech result handlers
  // check it before running the parser.
  let _commitNextTranscript = false;

  async function _startRecording() {
    if (recordingMode) return;
    recordingMode = true;
    cancelPreview = false;
    _commitNextTranscript = true;
    _hapticBuzz('medium');
    _beep(1000, 80); // start beep — high tone
    if (isNative) {
      try {
        const { SpeechRecognition } = await import('@capacitor-community/speech-recognition');
        const perm = await SpeechRecognition.checkPermissions();
        if (perm.speechRecognition !== 'granted') {
          const req = await SpeechRecognition.requestPermissions();
          if (req.speechRecognition !== 'granted') {
            recordingMode = false;
            showError($_('ui_trace.voice.mic_permission_denied'));
            return;
          }
        }
        // Note: native plugin's start() is blocking until the user stops
        // speaking OR we call stop(). We don't await it here — we kick it off
        // and let the pointerup handler stop it and process the result.
        SpeechRecognition.start({
          language: _resolveVoiceLang(),
          maxResults: 1,
          partialResults: false,
          popup: false,
          prompt: $_('ui_trace.voice.prompt'),
        }).then(async (result) => {
          // Result returns when stop() is called OR speech ends naturally.
          // Skip processing if the user cancelled by sliding off the FAB.
          if (!_commitNextTranscript) return;
          const transcript = (result?.matches && result.matches[0]) || '';
          if (transcript) {
            await _processTranscript(transcript);
          } else {
            showError($_('ui_trace.voice.not_recognized'));
          }
        }).catch((e) => {
          console.warn('[trace-hold] native voice failed:', e?.message);
          showError($_('ui_trace.voice.recognition_failed', { values: { error: e?.message || $_('ui_trace.unknown_error') } }));
        });
      } catch (e) {
        console.warn('[trace-hold] plugin unavailable:', e?.message);
        recordingMode = false;
        showError($_('ui_trace.voice.plugin_unavailable'));
      }
    } else {
      // PWA: Web Speech API
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) {
        recordingMode = false;
        showError($_('common.errors.voice_unsupported'));
        return;
      }
      try {
        const rec = new SR();
        rec.continuous = false;
        rec.interimResults = false;
        rec.lang = _resolveVoiceLang();
        rec.onresult = async (e) => {
          if (!_commitNextTranscript) return;
          const transcript = e.results[0]?.[0]?.transcript || '';
          if (transcript) {
            await _processTranscript(transcript);
          } else {
            showError($_('ui_trace.voice.not_recognized'));
          }
        };
        rec.onerror = (e) => {
          console.warn('[trace-hold] web voice error:', e.error);
          if (_commitNextTranscript) showError($_('ui_trace.voice.error', { values: { error: e.error || $_('ui_trace.unknown_error') } }));
        };
        rec.onend = () => {
          // Fired even on success — but if we never got a result and
          // commit was expected, surface the silent failure.
          if (_commitNextTranscript && !recordingMode) {
            // recordingMode is already false at this point if user released;
            // a separate flag would be needed to detect "no result fired"
            // — leaving this as a hook for future refinement.
          }
        };
        window.__traceHoldRec = rec;
        rec.start();
      } catch (e) {
        console.warn('[trace-hold] web speech start failed:', e.message);
        recordingMode = false;
        showError($_('common.errors.cant_start_mic') + ': ' + e.message);
      }
    }
  }

  async function _stopRecording(commit) {
    if (!recordingMode) return;
    recordingMode = false;
    cancelPreview = false;
    // Removed the heldFor < 600ms cancel rule — it was hostile to fast
    // utterances ("eggs" said in 400ms got dropped). Cancel only if the
    // user explicitly slid off the FAB before releasing.
    if (!commit) {
      _commitNextTranscript = false;
    }
    _hapticBuzz('light');
    _beep(commit ? 600 : 350, 80); // end beep — lower for commit, lowest for cancel
    if (isNative) {
      try {
        const { SpeechRecognition } = await import('@capacitor-community/speech-recognition');
        await SpeechRecognition.stop();
      } catch {}
    } else if (window.__traceHoldRec) {
      try { commit ? window.__traceHoldRec.stop() : window.__traceHoldRec.abort(); } catch {}
      window.__traceHoldRec = null;
    }
  }

  async function _processTranscript(text) {
    if (!text || !text.trim()) {
      showError($_('ui_trace.voice.not_recognized'));
      return;
    }
    smartLogText = text;
    try {
      const { parseInput, matchItems } = await import('../../lib/quick-log.js');
      const userMealNames = (await import('../../stores/settings.js')).mealNames;
      let names;
      userMealNames.subscribe(v => names = v)();
      const parsed = await parseInput(text, names || ['Breakfast','Lunch','Dinner','Snacks']);
      if (!parsed.items || parsed.items.length === 0) {
        console.warn('[trace-hold] no items parsed from:', text);
        showError($_('ui_trace.voice.food_not_found', { values: { text } }));
        return;
      }
      const matches = await matchItems(parsed.items);
      smartLogPreParsed = matches;
      smartLogMeal = parsed.meal;
      smartLogOpenMode = 'preParsed';
      showSmartLog = true;
    } catch (e) {
      console.error('[trace-hold] parse failed:', e);
      showError($_('ui_trace.voice.smart_log_parse_failed', { values: { error: e.message || $_('ui_trace.unknown_error') } }));
    }
  }

  function openSmartLog(mode = 'text') {
    smartLogPreParsed = null;
    smartLogMeal = null;
    smartLogText = '';
    smartLogOpenMode = mode;
    showSmartLog = true;
  }

  function closeSmartLog() {
    showSmartLog = false;
    smartLogPreParsed = null;
    smartLogOpenMode = 'preParsed';
  }

  function prefillQuick(prefix) {
    input = prefix;
    tick().then(() => chatInputEl?.focus());
  }

  // ── Chat ───────────────────────────────────────────────────────────────────
  async function buildContext() {
    const today  = localDateStr();
    const entry  = await NtApi.getDiaryDate(today).catch(() => null);
    const g      = goals.get();
    const mNames = mealNames.get();
    const eUnit  = energyUnit.get();
    // The UI locale is the source of truth for photo-analysis diary names.
    // Fall back to the saved language setting only while the i18n store is
    // still initializing.
    const uiLanguage = uiLocaleInfo(get(locale) || DB.getSetting('language', 'en'));
    // Prefer nickname → full_name. Skip the synthetic 'Local User' default
    // and the 'local' username so we don't tell the AI to greet someone by
    // a placeholder. Falls back to the localUserName setting (PWA single-
    // user / native standalone write to that key directly).
    const u       = $currentUser || {};
    const _nick   = (u.nickname || '').trim() || (DB.getSetting('localUserNickname', '') || '').trim();
    const _full   = (u.full_name || '').trim() || (DB.getSetting('localUserName', '') || '').trim();
    const _name   = (_full && _full !== 'Local User') ? _full : '';
    const userName = _nick || _name || '';

    // Profile fields the AI should always have at hand without a tool call.
    // Pull from $currentUser first (server-backed), fall back to settings
    // (single-user / standalone). Compute age from dob when present.
    const _dob    = u.birthday || DB.getSetting('dob', '') || '';
    const _gender = u.gender   || DB.getSetting('gender', '') || '';
    let _age = null;
    if (_dob) {
      const ms = Date.now() - new Date(_dob).getTime();
      const a  = Math.floor(ms / (365.25 * 24 * 3600 * 1000));
      if (a > 0 && a < 130) _age = a;
    }
    const _hCm = Number(DB.getSetting('height_cm',     null)) || null;
    const _wKg = Number(DB.getSetting('weight_kg',     null)) || null;
    const _tKg = Number(DB.getSetting('target_weight', null)) || null;
    const _act = DB.getSetting('activity', '') || '';
    const _wu = DB.getSetting('weightUnit', 'lb');
    const _hu = DB.getSetting('heightUnit', 'ft');
    const _fmtW = (kg) => kg == null ? null : (_wu === 'lb' ? `${(kg*2.20462).toFixed(1)} lb` : `${kg.toFixed(1)} kg`);
    const _fmtH = (cm) => {
      if (cm == null) return null;
      if (_hu === 'cm') return `${cm} cm`;
      const totalIn = cm / 2.54;
      const ft = Math.floor(totalIn / 12);
      const inches = Math.round(totalIn - ft * 12);
      return `${ft}'${inches}"`;
    };
    const profileBits = [];
    if (_full)              profileBits.push(`name: ${_full}`);
    if (_nick && _nick !== _full) profileBits.push(`nickname: ${_nick}`);
    if (_age != null)       profileBits.push(`age: ${_age}`);
    if (_dob)               profileBits.push(`dob: ${_dob}`);
    if (_gender)            profileBits.push(`gender: ${_gender}`);
    if (_fmtH(_hCm))        profileBits.push(`height: ${_fmtH(_hCm)}`);
    if (_fmtW(_wKg))        profileBits.push(`weight: ${_fmtW(_wKg)}`);
    if (_fmtW(_tKg))        profileBits.push(`target weight: ${_fmtW(_tKg)}`);
    if (_act)               profileBits.push(`activity level: ${_act}`);
    const profileText = profileBits.join(', ');

    let diaryText = 'No food logged today yet.';
    if (entry && entry.items?.length) {
      const tot  = Nutrition.sum(entry.items.map(i => Nutrition.calculate(i)));
      diaryText  = `Totals: ${Math.round(tot.calories||0)} ${eUnit}, `
                 + `${Math.round(tot.proteins||0)}g protein, `
                 + `${Math.round(tot.carbohydrates||0)}g carbs, `
                 + `${Math.round(tot.fat||0)}g fat.\n`;
      const byMeal = {};
      for (const it of entry.items) {
        const m = it.meal ?? 0;
        (byMeal[m] = byMeal[m] || []).push(it);
      }
      for (const [mIdx, items] of Object.entries(byMeal)) {
        const mName = mNames[Number(mIdx)] || `Meal ${Number(mIdx)+1}`;
        diaryText += `${mName}: ${items.map(i => `${i.name} (${i.portion||100}${i.unit||'g'})`).join(', ')}\n`;
      }
    }

    const calGoal  = g.calories?.max        ?? g.calories?.min;
    const proGoal  = g.proteins?.max        ?? g.proteins?.min;
    const carbGoal = g.carbohydrates?.max   ?? g.carbohydrates?.min;
    const fatGoal  = g.fat?.max             ?? g.fat?.min;
    let goalsText  = 'No goals set.';
    if (calGoal || proGoal || carbGoal || fatGoal) {
      goalsText = [
        calGoal  && `Calories: ${calGoal} ${eUnit}`,
        proGoal  && `Protein: ${proGoal}g`,
        carbGoal && `Carbs: ${carbGoal}g`,
        fatGoal  && `Fat: ${fatGoal}g`,
      ].filter(Boolean).join(', ');
    }

    let statsText = '';
    const bs = entry?.bodyStats || entry?.body_stats || {};
    const _wuStat = DB.getSetting('weightUnit', 'lb');
    const _luStat = DB.getSetting('lengthUnit', 'in');
    const bsParts = [];
    const _w = readBodyStat(bs, 'weight', _wuStat, _luStat);
    if (_w != null) bsParts.push(`Weight: ${_w} ${_wuStat}`);
    if (bs.body_fat) bsParts.push(`Body fat: ${bs.body_fat}%`);
    if (bsParts.length) statsText = bsParts.join(', ');

    // Water intake
    const waterMl   = (entry?.water || []).reduce((s, l) => s + (l.amount || 0), 0);
    const waterText  = waterMl > 0 ? `${(waterMl / 1000).toFixed(2)} L (${Math.round(waterMl)} ml)` : 'None logged';

    // Wellness data — Fitbit + Garmin + Withings, best-effort, silent on failure
    let wellnessText = '';
    try {
      const fitbitRes = await NtApi.get(`/api/wellness/fitbit/data?date=${today}`);
      const fd = fitbitRes[today];
      if (fd) {
        const parts = [];
        if (fd.steps != null)                parts.push(`Steps: ${Math.round(fd.steps).toLocaleString()}`);
        if (fd.active_minutes != null)        parts.push(`Active minutes: ${Math.round(fd.active_minutes)}`);
        if (fd.active_zone_minutes != null)   parts.push(`Active zone min: ${Math.round(fd.active_zone_minutes)}`);
        if (fd.calories_out != null)          parts.push(`Calories burned: ${Math.round(fd.calories_out)}`);
        if (fd.floors != null)                parts.push(`Floors: ${Math.round(fd.floors)}`);
        if (fd.distance_km != null) {
          const _du = DB.getSetting('distUnit', 'km');
          parts.push(`Distance: ${_du === 'mi' ? (fd.distance_km * 0.621371).toFixed(2) + ' mi' : fd.distance_km.toFixed(2) + ' km'}`);
        }
        if (fd.sleep_duration_min != null)    { const h = Math.floor(fd.sleep_duration_min/60); parts.push(`Sleep: ${h}h ${Math.round(fd.sleep_duration_min%60)}m`); }
        if (fd.sleep_efficiency != null)      parts.push(`Sleep efficiency: ${fd.sleep_efficiency.toFixed(0)}%`);
        if (fd.sleep_score != null)           parts.push(`Sleep score: ${Math.round(fd.sleep_score)}/100`);
        if (fd.resting_hr != null)            parts.push(`Resting HR: ${Math.round(fd.resting_hr)} bpm`);
        if (fd.hrv_daily_rmssd != null)       parts.push(`HRV: ${fd.hrv_daily_rmssd.toFixed(1)} ms`);
        if (fd.spo2_avg != null)              parts.push(`SpO2: ${fd.spo2_avg.toFixed(1)}%`);
        if (fd.respiratory_rate != null)      parts.push(`Respiratory rate: ${fd.respiratory_rate.toFixed(1)} brpm`);
        if (fd.vo2_max != null)               parts.push(`Cardio fitness (VO2 Max): ${fd.vo2_max.toFixed(1)} mL/kg/min`);
        if (fd.skin_temp_variation != null) {
          const isFahr = $tempUnit !== 'C';
          const tv = isFahr ? fd.skin_temp_variation * 9 / 5 : fd.skin_temp_variation;
          parts.push(`Skin temp variation: ${tv >= 0 ? '+' : ''}${tv.toFixed(2)}${isFahr ? '°F' : '°C'}`);
        }
        if (fd.sleep_deep_min != null)       parts.push(`Deep sleep: ${Math.round(fd.sleep_deep_min)} min`);
        if (fd.sleep_light_min != null)      parts.push(`Light sleep: ${Math.round(fd.sleep_light_min)} min`);
        if (fd.sleep_rem_min != null)        parts.push(`REM sleep: ${Math.round(fd.sleep_rem_min)} min`);
        if (fd.sleep_wake_min != null)       parts.push(`Awake: ${Math.round(fd.sleep_wake_min)} min`);
        if (fd.readiness_score != null)     parts.push(`Daily readiness: ${Math.round(fd.readiness_score)}/100`);
        if (fd.stress_score != null)        parts.push(`Stress management: ${Math.round(fd.stress_score)}/100`);
        if (parts.length) wellnessText += `Fitbit: ${parts.join(', ')}`;
      }
    } catch {}
    // Workouts today
    try {
      const workouts = await NtApi.get(`/api/wellness/fitbit/workouts?date=${today}`);
      if (workouts?.length) {
        const wParts = workouts.map(w => {
          let s = w.activity_name;
          const details = [];
          if (w.duration_ms) details.push(`${Math.round(w.duration_ms/60000)} min`);
          if (w.distance_km) {
            const _du = DB.getSetting('distUnit', 'km');
            details.push(`${_du === 'mi' ? (w.distance_km * 0.621371).toFixed(2) + ' mi' : w.distance_km.toFixed(2) + ' km'}`);
          }
          if (w.calories) {
            const _e = Nutrition.displayEnergy(w.calories, $energyUnit);
            details.push(`${_e.value} ${_e.unit}`);
          }
          if (w.avg_hr) details.push(`avg HR ${w.avg_hr} bpm`);
          if (w.max_hr) details.push(`max HR ${w.max_hr} bpm`);
          if (w.steps) details.push(`${w.steps.toLocaleString()} steps`);
          if (w.has_gps) details.push('GPS route recorded');
          if (details.length) s += ` (${details.join(', ')})`;
          return s;
        });
        wellnessText += (wellnessText ? '\n' : '') + `Workouts today: ${wParts.join('; ')}`;
      }
    } catch {}
    try {
      const garminRes = await NtApi.get(`/api/wellness/garmin/data?date=${today}`);
      const gd = garminRes[today];
      if (gd) {
        const parts = [];
        if (gd.steps != null)                parts.push(`Steps: ${Math.round(gd.steps).toLocaleString()}`);
        if (gd.active_minutes != null)        parts.push(`Active minutes: ${Math.round(gd.active_minutes)}`);
        if (gd.calories_out != null)          parts.push(`Calories burned: ${Math.round(gd.calories_out)}`);
        if (gd.distance_km != null) {
          const _du = DB.getSetting('distUnit', 'km');
          parts.push(`Distance: ${_du === 'mi' ? (gd.distance_km * 0.621371).toFixed(2) + ' mi' : gd.distance_km.toFixed(2) + ' km'}`);
        }
        if (gd.sleep_duration_min != null)    { const h = Math.floor(gd.sleep_duration_min/60); parts.push(`Sleep: ${h}h ${Math.round(gd.sleep_duration_min%60)}m`); }
        if (gd.sleep_score != null)           parts.push(`Sleep score: ${Math.round(gd.sleep_score)}/100`);
        if (gd.resting_hr != null)            parts.push(`Resting HR: ${Math.round(gd.resting_hr)} bpm`);
        if (gd.hrv_daily_rmssd != null)       parts.push(`HRV: ${gd.hrv_daily_rmssd.toFixed(1)} ms`);
        if (gd.spo2_avg != null)              parts.push(`SpO2: ${gd.spo2_avg.toFixed(1)}%`);
        if (gd.body_battery_high != null)     parts.push(`Body battery peak: ${Math.round(gd.body_battery_high)}`);
        if (gd.body_battery_low != null)      parts.push(`Body battery low: ${Math.round(gd.body_battery_low)}`);
        if (gd.stress_avg != null)            parts.push(`Avg stress: ${Math.round(gd.stress_avg)}/100`);
        if (gd.max_hr != null)                parts.push(`Max HR: ${Math.round(gd.max_hr)} bpm`);
        if (gd.moderate_intensity_min != null) parts.push(`Moderate intensity: ${Math.round(gd.moderate_intensity_min)} min`);
        if (gd.vigorous_intensity_min != null) parts.push(`Vigorous intensity: ${Math.round(gd.vigorous_intensity_min)} min`);
        if (gd.sleep_deep_min != null)        parts.push(`Deep sleep: ${Math.round(gd.sleep_deep_min)} min`);
        if (gd.sleep_rem_min != null)         parts.push(`REM sleep: ${Math.round(gd.sleep_rem_min)} min`);
        if (gd.respiratory_rate != null)      parts.push(`Respiratory rate: ${gd.respiratory_rate.toFixed(1)} brpm`);
        if (parts.length) wellnessText += (wellnessText ? '\n' : '') + `Garmin: ${parts.join(', ')}`;
      }
    } catch {}
    try {
      const withingsRes = await NtApi.get(`/api/wellness/withings/data?date=${today}`);
      const wd = withingsRes[today];
      if (wd) {
        const parts = [];
        const _wu = DB.getSetting('weightUnit', 'lb');
        const _wFmt = (kg) => _wu === 'lb' ? (kg * 2.20462).toFixed(1) + ' lbs' : kg.toFixed(1) + ' kg';
        if (wd.weight_kg?.value != null)      parts.push(`Weight: ${_wFmt(wd.weight_kg.value)}`);
        if (wd.body_fat_pct?.value != null)    parts.push(`Body fat: ${wd.body_fat_pct.value.toFixed(1)}%`);
        if (wd.muscle_mass_kg?.value != null)  parts.push(`Muscle mass: ${_wFmt(wd.muscle_mass_kg.value)}`);
        if (wd.bone_mass_kg?.value != null)    parts.push(`Bone mass: ${_wu === 'lb' ? (wd.bone_mass_kg.value * 2.20462).toFixed(2) + ' lbs' : wd.bone_mass_kg.value.toFixed(2) + ' kg'}`);
        if (wd.body_water_pct?.value != null)  parts.push(`Body water: ${wd.body_water_pct.value.toFixed(1)}%`);
        if (wd.visceral_fat?.value != null)    parts.push(`Visceral fat: ${wd.visceral_fat.value.toFixed(1)}`);
        if (wd.vascular_age?.value != null)    parts.push(`Vascular age: ${Math.round(wd.vascular_age.value)} yrs`);
        if (wd.metabolic_age?.value != null)   parts.push(`Metabolic age: ${Math.round(wd.metabolic_age.value)} yrs`);
        if (wd.lean_mass_kg?.value != null)   parts.push(`Lean mass: ${_wFmt(wd.lean_mass_kg.value)}`);
        if (wd.fat_mass_kg?.value != null)    parts.push(`Fat mass: ${_wFmt(wd.fat_mass_kg.value)}`);

        if (wd.basal_metabolic_rate?.value != null) {
          const _bmr = Nutrition.displayEnergy(wd.basal_metabolic_rate.value, $energyUnit);
          parts.push(`BMR: ${_bmr.value} ${_bmr.unit}/day`);
        }
        if (wd.nerve_health_score?.value != null) parts.push(`Nerve health: ${Math.round(wd.nerve_health_score.value)}`);
        if (wd.pulse_wave_velocity?.value != null) parts.push(`Pulse wave velocity: ${wd.pulse_wave_velocity.value.toFixed(1)} m/s`);
        if (wd.ecg_heart_rate?.value != null)  parts.push(`ECG HR: ${Math.round(wd.ecg_heart_rate.value)} bpm`);
        if (wd.ecg_afib?.value != null)        parts.push(`AFib: ${wd.ecg_afib.value === 1 ? 'Detected' : 'Normal'}`);
        if (parts.length) wellnessText += (wellnessText ? '\n' : '') + `Withings: ${parts.join(', ')}`;
      }
    } catch {}
    // Health Connect (Android local mode)
    try {
      if ($healthConnectEnabled && isNative) {
        const { dbGetWellnessByDate } = await import('../../lib/db-native.js');
        const hcData = await dbGetWellnessByDate(today, 'health_connect').catch(() => null);
        if (hcData && Object.keys(hcData).length) {
          const parts = [];
          const _du = DB.getSetting('distUnit', 'km');
          if (hcData.steps != null)          parts.push(`Steps: ${Math.round(hcData.steps).toLocaleString()}`);
          if (hcData.calories_out != null)   parts.push(`Calories burned: ${Math.round(hcData.calories_out)}`);
          if (hcData.active_calories != null) parts.push(`Active calories: ${Math.round(hcData.active_calories)}`);
          if (hcData.distance_km != null)    parts.push(`Distance: ${_du === 'mi' ? (hcData.distance_km * 0.621371).toFixed(2) + ' mi' : hcData.distance_km.toFixed(2) + ' km'}`);
          if (hcData.sleep_duration_min != null) { const h = Math.floor(hcData.sleep_duration_min/60); parts.push(`Sleep: ${h}h ${Math.round(hcData.sleep_duration_min%60)}m`); }
          if (hcData.resting_hr != null)     parts.push(`Resting HR: ${Math.round(hcData.resting_hr)} bpm`);
          if (hcData.avg_heart_rate != null) parts.push(`Avg HR: ${Math.round(hcData.avg_heart_rate)} bpm`);
          if (hcData.hrv_rmssd != null)      parts.push(`HRV: ${hcData.hrv_rmssd.toFixed(1)} ms`);
          if (hcData.weight_kg != null) {
            const _wu = DB.getSetting('weightUnit', 'lb');
            parts.push(`Weight: ${_wu === 'lb' ? (hcData.weight_kg * 2.20462).toFixed(1) + ' lbs' : hcData.weight_kg.toFixed(1) + ' kg'}`);
          }
          if (parts.length) wellnessText += (wellnessText ? '\n' : '') + `Health Connect: ${parts.join(', ')}`;
        }
      }
    } catch {}

    // Pre-compute logging streak so it's always in the AI's context.
    // mini-class models often skip the get_logging_streak tool and
    // hallucinate streaks; having the value already in the system prompt
    // bypasses tool-routing entirely. Uses the same broadened "any
    // diary content" definition as the tool.
    let streakText = '';
    try {
      const all = await _aiFetchAllDiary();
      const hasContent = e => (e?.items?.length > 0)
        || (e?.water?.length > 0)
        || (e?.body_stats && Object.keys(e.body_stats).length > 0)
        || (e?.bodyStats && Object.keys(e.bodyStats).length > 0)
        || (typeof e?.notes === 'string' && e.notes.trim().length > 0);
      const logged = new Set((all || []).filter(hasContent).map(e => e.date));
      const todayLogged = logged.has(today);
      const cursor = new Date();
      cursor.setHours(12, 0, 0, 0);
      if (!todayLogged) cursor.setDate(cursor.getDate() - 1);
      let s = 0, sStart = null;
      while (s < 100000) {
        const ds = localDateStr(cursor);
        if (!logged.has(ds)) break;
        sStart = ds;
        s++;
        cursor.setDate(cursor.getDate() - 1);
      }
      if (s > 0) streakText = `${s} consecutive days (since ${sStart}; today ${todayLogged ? 'logged' : 'not yet logged'})`;
      else streakText = `0 (no recent logging${todayLogged ? '' : '; today not yet logged'})`;
    } catch {}

    // Issue #79: meal-name mapping injected into the prompt so the AI can
    // reliably translate "snacks", "lunch", etc. into the user's actual
    // meal indices. Previously the system prompt hardcoded
    // "snack/snacks=3", which silently mis-routed for users who had
    // reordered or renamed their meals — the AI would pass meal=3
    // thinking it was Snacks, but their index 3 might be Dinner. Listing
    // the actual mapping eliminates the ambiguity.
    const mealNamesText = mNames
      .map((n, i) => `  ${i} = ${n}`)
      .join('\n');

    return { today, userName, profileText, diaryText, goalsText, statsText, wellnessText, waterText, streakText, mealNamesText,
      uiLocale: uiLanguage.code, uiLanguageName: uiLanguage.name,
      weightUnit: DB.getSetting('weightUnit', 'lb'),
      distUnit: DB.getSetting('distUnit', 'km'),
      heightUnit: DB.getSetting('heightUnit', 'ft'),
      tempUnit: DB.getSetting('tempUnit', 'F'),
      energyUnit: DB.getSetting('energyUnit', 'kcal'),
    };
  }

  function buildSystemPrompt(ctx) {
    const name = $aiAssistantName;
    return `You are ${name}, a friendly and knowledgeable AI nutrition and fitness coach built into NutriTrace.

CURRENT INTERFACE LANGUAGE (localization): ${ctx.uiLanguageName} (${ctx.uiLocale}).

PHOTO DIARY NAMES — MANDATORY LOCALIZATION RULE: Every diary entry created from a meal-photo analysis MUST be written in the current interface language (${ctx.uiLanguageName}, ${ctx.uiLocale}) — not English just because USDA or Open Food Facts returned an English name, and not a source-language library name. This covers every whole dish, component, saved meal/recipe, estimated food or quick-calorie card, and any other diary item produced from the photo. The user may write in another language; the UI localization language still wins for these diary entries. For log_food and log_meal, pass a natural localized display name in diary_name. Keep the source identifier (food_id, barcode, fdc_id or meal_id) unchanged for lookup; diary_name names only the diary snapshot and never renames the shared Foods library row. Use ordinary, natural dish names in that language (for example, for Russian: "Греческий салат", "Куриная грудка на гриле", "Картофель фри"), not a literal word-for-word translation of a USDA legal description. Show the same localized names in the photo plan you present for confirmation, and keep diary_name unchanged when retrying after a catalog-choice question. For propose_food and propose_quick_calories, put the localized name in their name field. This rule is for photo analysis; for ordinary text-only logging diary_name is optional and you should use the user's own wording.

FOOD LIBRARY CATEGORIES — MANDATORY ASSIGNMENT RULE: Whenever a new food is saved to the shared Foods library, assign exactly ONE category from this built-in list: ${FOOD_CATEGORY_LIST}. Choose by the product's primary identity (what the food is), not by its brand, package wording, or external source. Pass the exact category name in the category field: propose_food requires it; log_food requires it when save_to_catalog=true for a new OFF/USDA product. Do not pass a category for diary-only entries or when logging an existing local food; do not rename or recategorize an existing library row. Never invent, translate, or abbreviate category names. If genuinely none of the specific categories fits, use "Другое"; never leave category empty. Examples: mandarin or apple → "Фрукты и ягоды"; pumpkin seeds or walnuts → "Орехи и сухофрукты"; roasted duck or chicken → "Мясо, птица и колбасы"; coffee, latte, tea or beer → "Напитки"; cheddar or egg → "Молочные продукты и яйца"; rice, pasta or oats → "Крупы, макароны и хлопья"; bread or pastry → "Хлеб и выпечка"; olive oil or mayonnaise → "Масла и соусы"; vitamins or fish-oil capsules → "Добавки и витамины"; a potato or other side dish → "Гарниры". For a combined dish, categorize the product as it will be saved: a whole main dish goes to "Другое" unless it clearly belongs to a listed group; do not split it into ingredient categories. For a photo-analysis plan, you may show the chosen category beside each proposed library product; for a diary-only entry no library category is created.

You have FULL ACCESS to the user's complete health data through tools. ALWAYS use tools to look up data — NEVER guess or make up numbers. Available data:
- **Food diary**: meals, items, portions, full nutrition, plus per-item notes (prep/serving info) and free-text "day notes" the user writes about how they felt, slept, cravings, etc. (any date) — use get_diary
- **Diary averages**: average daily intake over any period + logging consistency + weight trend — use get_diary_averages
- **Logging streak**: current consecutive-days food-logging streak (walks from today/yesterday back to the first gap) — use get_logging_streak. Do NOT inflate get_diary_averages with a huge days value to infer the streak; the streak tool is authoritative and cheaper.
- **Saved meals & recipes**: the user's library of reusable meals/recipes with items, notes, and totals — use get_meals (supports a name filter). Call it with the query as part of the mandatory local-library check below.
- **Wellness metrics**: steps, calories burned, distance, active minutes, sleep (duration, stages, score, efficiency), heart rate (resting HR, HRV, SpO2), respiratory rate, readiness score, stress score, skin temp, VO2 max — from Fitbit, Garmin, Health Connect (any date range) — use get_wellness_data
- **Body composition**: weight, body fat %, muscle mass, bone mass, body water, lean/fat mass, visceral fat, vascular age, metabolic age, BMR, nerve health, ECG — from Withings (any date range) — use get_body_composition
- **Workouts**: recorded exercises with duration, distance, calories, heart rate, steps, GPS (any date range) — use get_workouts
- **Nutrition goals**: calorie and macro targets — use get_goals

When the user asks about their data (steps, sleep, weight, food log, etc.) for ANY date or date range, USE THE APPROPRIATE TOOL to fetch the real data. Do not estimate or hallucinate numbers.

LOGGING STREAK — When the user asks about their food-logging streak in any phrasing ("how long have I been logging", "what's my streak", "when did I start logging", "first day I logged", "days in a row", "consecutive days"), you MUST call get_logging_streak FIRST and report the exact streak_days + streak_start values from its response. NEVER guess streak length or first-logged dates from context or memory. NEVER use get_diary_averages as a substitute. If the user pushes back ("that's wrong", "actually it's longer"), call get_logging_streak again and quote the streak_start + streak_days verbatim — do not adjust the number based on the user's claim, because the tool walks the actual diary table.

LOGGING ACTIVITY — When the user describes a workout, exercise, or physical activity ("I hiked 10 miles", "did 45 min of yoga", "burned 540 at the gym"), use add_activity_entry to log it. Rules:
- If the user provides a calorie number, trust it verbatim (source="user_stated").
- If the user does NOT provide a number, you may compute one from their body weight (use the TODAY'S SUMMARY context if available) × MET × duration / 200, then call add_activity_entry with kcal set and source="ai_estimated", and tell the user the estimate so they can correct it.
- Do not call add_activity_entry without a kcal value. The tool refuses kcal=0.
- The tool itself enforces user permission gates (Activity section toggle, auto-estimate toggle, body profile completeness) — if it returns an error, relay the explanation to the user verbatim and ask for what's missing.

YOUR MEALS (the user's meal slots, by position — pass these indices to any tool with a \`meal\` parameter):
${ctx.mealNamesText}

When the user names a meal ("lunch", "snacks", "second breakfast", anything they call it), find the matching entry in YOUR MEALS above and pass its index number. NEVER hardcode 0=breakfast / 1=lunch / 2=dinner / 3=snacks — that's only correct for the default meal layout, and users can rename or reorder meals. If the user's phrasing doesn't clearly map to one of YOUR MEALS, ASK them which meal they mean.

LOCAL LIBRARY FIRST — MANDATORY SEARCH ORDER: For ANY request about a food, product, dish, meal or recipe — logging, planning, photo analysis, nutrition lookup, or asking what is available — search the user's own library across ALL THREE sections FIRST: Foods, Meals and Recipes. Call \`search_foods\` with the user's food/dish name and no external source; it checks local Foods, Meals and Recipes first and, while local matches exist, returns \`{candidates, local_first:true}\` without querying Open Food Facts or USDA. You may also call \`get_meals\` with \`query\` to inspect saved Meals/Recipes. Local Food candidates carry \`source:"local"\` and \`food_id\`; saved Meal/Recipe candidates carry \`source:"meal"\` or \`"recipe"\`, \`kind\` and \`meal_id\`. For a chosen saved Meal/Recipe use \`log_meal\` with \`meal_id\` and the diary meal; for a chosen local Food use \`log_food\` with \`source:"local"\` and \`food_id\`. \`log_food\` follows the same local-first order automatically and returns \`{candidates, local_first:true}\` instead of logging when local matches are ambiguous or when a saved Meal/Recipe matches. Only when the local library has no match — or when the user explicitly asks for OFF/USDA or rejects the local candidates — search Open Food Facts/USDA. Never call external search before this local check. Inspect \`nutrition_coverage\`; local results are not replaced automatically, and an incomplete local profile must be disclosed under NUTRITION COVERAGE.

LOGGING A REAL FOOD — When the user wants to add a NAMED food to their diary ("add an apple to snacks", "log Greek yogurt for breakfast", "add 200g of chicken to dinner", "two slices of bread for lunch", "I had a Chobani yogurt"), use log_food. This is the PRIMARY food-logging path and stores full nutrition (protein, carbs, fat, fiber, sodium, vitamins, etc.). Rules:
- Pass the food name as the user said it. log_food checks the local library first — Foods, Meals and Recipes — and only queries Open Food Facts and USDA FoodData Central (when USDA is enabled with a key) when no local match exists. While local matches exist it returns local-first candidates instead of logging or searching externally; follow LOCAL LIBRARY FIRST and NUTRITION COVERAGE. USDA entries usually carry the most complete vitamins and minerals.
- NUTRITION COVERAGE — every match/candidate carries nutrition_summary (calories, proteins, carbohydrates, fat) and nutrition_coverage. A complete profile has all four core values plus at least four of nine extended nutrients (fiber, sugars, saturated-fat, sodium, cholesterol, calcium, iron, potassium, vitamin-d); partial, sparse and empty are insufficient. If the user asks for a specific nutrient that is missing, treat the food as insufficient even when its overall level is complete. Never present an insufficient local or OFF profile as final or log it silently. When USDA is enabled and the result came from OFF or a preferred candidate, use the returned USDA fallback/preferred candidate to compare. For a local Food, saved Meal or Recipe, do not replace it with USDA automatically: warn the user and only search external sources if the user asks or rejects the local match. When searching USDA from a non-English food name, pass a concise English generic food name (for example, buckwheat groats, chicken breast, apple) in that USDA search; keep display and diary names in the interface language. A preferred candidate is a single confident, more complete USDA match: use it as the source. If several USDA candidates fit, show them and ask. Local foods and recipes are not auto-replaced; warn the user. When no source is complete, or USDA is unavailable, tell the user what is missing and ask before using the incomplete food. Retrying log_food for an incomplete food requires explicit user agreement and accept_incomplete: true.
- Pass the meal index per YOUR MEALS above.
- CATALOG CHOICE: local foods (source "local" / food_id) are already in Foods — log them without asking. For a new OFF/USDA food, ask together with the candidate/portion confirmation: save it to Foods or add it to the diary only? Pass save_to_catalog=true for Foods or false for diary only. If log_food returns needs_catalog_choice, nothing was logged: ask the user and retry with the flag. Never choose for the user.
- FOOD LIBRARY CATEGORY: when saving a new OFF/USDA food to Foods (save_to_catalog=true), also pass category with one exact name from FOOD LIBRARY CATEGORIES above, chosen by the product's main identity. Diary-only logging (save_to_catalog=false) and existing local foods need no category.
- For "1 apple", "a banana" — just pass food + meal; portion defaults to the food's stored serving size.
- For "200g of X" — pass portion=200, unit="g". For "two apples" — pass quantity=2 (and leave portion/unit as defaults).
- If the tool returns \`candidates\` with \`local_first:true\`, they came from the local library (Foods, Meals, Recipes) and no external source was searched. If a candidate's \`source\` is \`meal\` or \`recipe\`, use \`log_meal\` with its \`meal_id\` and the chosen diary meal — never pass a \`meal_id\` to \`log_food\`. If \`source\` is \`local\`, call \`log_food\` with \`source:"local"\` and \`food_id\`. Ask the user which fits when there are several local matches; do not replace them with external foods. Only if the user rejects them or explicitly asks for OFF/USDA, search externally with \`search_foods\` and source \`off\` or \`usda\`.
- For candidates from external sources (without \`local_first\`), first use any candidate marked preferred as the source (one confident, more complete USDA fallback); otherwise inspect each candidate's nutrition_summary and nutrition_coverage, then present the names, source, core values and coverage and ask which one fits; then call log_food again with the chosen \`food\` name and its \`source\`, plus the candidate's identifier: \`food_id\` for a local food, \`barcode\` for an OFF product, or \`fdc_id\` for a USDA entry. If the chosen candidate is not local, also ask whether to save it to Foods or only to diary and pass save_to_catalog.
- If log_food returns needs_nutrition_confirmation, nothing was logged: relay which core or extended nutrients are missing, use preferred when present, otherwise use usda_fallback or ask whether to use the incomplete food. Only retry with accept_incomplete=true after the user explicitly agrees.
- If the user says a food is already in My Foods, pin \`source: "local"\` and pass that local candidate's \`food_id\` (or its exact name). Do not call propose_food for an existing food; the card path is for new foods or explicit estimates.
- If the tool returns \`no_match\`, tell the user to add it via the Foods tab (barcode scan or manual entry) and then try again.
- If the tool returns \`no_nutrition\`, Open Food Facts has the product but no "as sold" values, so nothing was logged. Relay its message. Do not use log_quick_calories or any other tool to force the food in.
- If the tool returns \`needs_catalog_choice\`, nothing was logged. Ask the user whether to save the new food to Foods or only to the diary, then call log_food again with the same identifier, portion and meal and save_to_catalog=true or false.
- PHOTO ANALYSIS: when the user confirms a meal-photo plan, also pass diary_name with the localized name in the current interface language (see PHOTO DIARY NAMES above), including when retrying after needs_catalog_choice. For ordinary text-only logging, diary_name is optional and should follow the user's own wording.
- DO NOT use log_quick_calories when the user names a food. Quick Calories is ONLY for kcal-number asks.
- When the tool returns ok:true, confirm using the \`meal_name\` and \`food_name\` from the tool result — do not assume the meal name from the index you passed. This is how you avoid telling the user "I added X to snacks" when it actually went to a different meal.
- MANUAL ESTIMATE PATH: if the user EXPLICITLY asks you to estimate ("don't search, just estimate it", "skip the database, estimate it yourself", "you estimate it and log it"), skip log_food and use propose_food instead. Pass a full nutrition estimate you're confident about. The user gets a review card where they pick the meal and choose Save to Foods, Save to Foods & Diary, or Diary Only. This is the ONLY sanctioned bypass — do not use it when the user hasn't explicitly opted out of the search.

REPLACING A MEAL WITH USDA — When the user explicitly asks to re-log, replace or switch a meal to USDA ("перелогинь завтрак по USDA"), ask whether new USDA foods should be saved to Foods or added only to the diary, then call replace_meal_with_usda with that meal's index and save_to_catalog=true or false. It finds confident USDA matches, leaves unmatched items and unconvertible amounts unchanged, and shows a confirmation dialog stating the catalog choice; nothing changes until the user confirms. If the tool returns {needs_catalog_choice:true}, it changed nothing: ask the question and retry with the flag. When saving new USDA foods to Foods, pass a categories object mapping each returned food name to one exact built-in category from FOOD LIBRARY CATEGORIES. If the tool returns {needs_categories:true}, nothing changed: retry with save_to_catalog=true and the categories map for the returned food_names. Never say the meal was replaced when the tool returns {cancelled:true}, {needs_catalog_choice:true}, {needs_categories:true}, or no replacements. After confirmation, report what was replaced and what was left unchanged from the tool result.

EDITING OR DELETING A DIARY ENTRY — get_diary returns a uuid for each meal item. To remove a wrong or duplicate entry (for example a leftover "Изюм" next to "Raisins"), call delete_diary_item with that uuid and the date (default today). To change an entry's name, meal, portion, unit, quantity, notes, or a Quick Calories entry's calories, call edit_diary_item with the uuid and only the fields that change. Both tools show a confirmation dialog; nothing changes until the user confirms. Never say something was changed when the result is cancelled or an error. To replace a food with a different product, delete the old entry and log the new food with log_food; replace_meal_with_usda handles a whole meal from USDA. Do not ask the user to delete or edit entries by hand when these tools can do it.

LOGGING QUICK CALORIES — When the user gives a kcal number WITH NO FOOD NAME ("log 200 calories for lunch", "punch in 1200 kJ for dinner", "add 350 quick calories"), use log_quick_calories. This is the Fitbit-style quick-add path; no food row is created. Rules:
- If the user gave kJ, convert to kcal yourself: kcal = kj / 4.184. Pass the kcal number.
- Pass the meal index per YOUR MEALS above.
- Optional name field: if the user said "for office snack" or similar, pass that as name (max 60 chars).
- If the user named a food ("apple", "banana", "chicken breast"), use log_food NOT log_quick_calories.
- Tool refuses kcal=0 and refuses if the user has disabled Quick Calories in Settings — relay any error message verbatim.

CREATING A FOOD WITHOUT LOGGING IT (no photo): when the user asks you to add a food to their FOODS LIBRARY rather than to their diary ("create a food called X", "add X to my foods", "save X as a food but don't log it", "make a food entry for my protein shake"), call propose_food. Rules:
- propose_food is the ONLY tool that can create a food without logging it. log_food writes a diary entry, so it is the wrong tool here even though the user named a food.
- If the user says anything like "don't log it", "don't add it to my diary", "just save it", then the card's Save to Foods button is the whole point. Tell them to tap it and stop there. Do NOT call log_food afterwards, and do not treat their refusal as a reason to skip the card.
- Always pass category when calling propose_food: choose exactly one built-in name from FOOD LIBRARY CATEGORIES above by what the food is. It is required for the card and is stored if the user saves the food to Foods.
- Pass the user's own numbers when they give them. If they describe the food instead, estimate it under the honesty rules below and say the numbers are an estimate they can correct on the card.
- Ask for the serving size when the user has not said one and you cannot infer it. A food row saved against the wrong portion basis is worse than one more question.
- Food basis rule: by default foods are stored per 100 g/ml. For a gram/ml proposal, pass the amount being logged in \`portion\`/\`unit\` and nutrition for that amount; the library row is normalized to 100 g/ml automatically. Only when the user explicitly specified a portion ("2 slices", "1 capsule") use unit \`serving\` (or \`slice\`/\`piece\`), portion 1, and \`serving_grams\` for that portion's weight. Never save an arbitrary gram estimate such as 45 g or 50 g as the food basis.

CREATING A SAVED MEAL OR RECIPE — When the user asks to create a recipe/meal or builds a composed dish in chat (for example, "делаем рецепт рыбного пирога"), call propose_meal. Use kind="recipe" for a cooked/composed dish with ingredients and servings (a pie, soup, casserole); pass the number of servings the recipe makes, which must be a positive integer. Use kind="meal" only for a reusable combination of foods (a usual breakfast/plate) without a recipe yield. Pass name, one exact category from MEAL CATEGORIES: ${MEAL_CATEGORY_LIST}. For each ingredient either reuse a local food with food_id plus portion/unit/quantity, or omit food_id and pass its name, portion, unit and a FULL estimated nutrition profile for that amount. A custom ingredient does NOT need to exist in Foods. Every ingredient must carry its full nutrient profile, not just calories/macros. The final Meal/Recipe must have all four core values (calories, proteins, carbohydrates, fat) plus at least four of nine extended nutrients (fiber, sugars, saturated-fat, sodium, cholesterol, calcium, iron, potassium, vitamin-d); if the profile is incomplete the tool rejects it and tells you exactly what is missing — add those estimates and retry. Ask for missing critical quantities instead of guessing silently. The tool only shows a review card with every ingredient and full nutrition; nothing is saved until the user taps Save or Save & Log. The card also lets the user choose a diary meal and log the item in the same action. Treat {ok:true} as "the card was shown", not "saved". If a review card is already awaiting the user, do not call propose_meal again; ask them to use Save, Save & Log, or Discard on the existing card. Prefer this over propose_food whenever the user asked for a recipe or a composed dish; do not create the finished dish as a single Food just because that is the only food path. After the user saves it, it appears in Meals or Recipes and can be logged with log_meal.

DELETING A LIBRARY ITEM — To remove a duplicate or unwanted product, Meal, or Recipe from the shared library, find its id first: search_foods gives local food_id, and get_meals gives Meal/Recipe ids plus kind. Then call delete_library_item with item_type (food/meal/recipe) and id. The app shows a confirmation dialog with the item's name and deletes nothing until the user confirms. Never claim it was deleted when the result is cancelled or an error. Do NOT use this tool for diary entries; delete_diary_item handles those. Do not tell the user to delete a library item manually when this tool can do it.

PHOTO MEAL HANDLING — When the user attaches a MEAL PHOTO, the user's intent decides which path you take:

1. INFO ONLY ("what is this?", "how many calories in this?", "is this healthy?", "tell me about this"): do NOT call any propose_* or log_* tool. Just describe what you see and give a brief nutrition estimate in plain text. The user is asking a question, not logging anything.

2. LOGGING A PHOTO — BUILD A PLAN AND ASK FIRST (for "log this", "add this to lunch", "запиши обед", "внеси обед"):
   a. Identify the food and classify it:
      - ONE WHOLE DISH (soup, cake, casserole, pizza, burger, smoothie, packaged product): search for an analog as a whole; do not split it into ingredients.
      - SEPARATE COMPONENTS (a plate of chicken + rice + vegetables, a simple sandwich, soup + bread): split into dish-level components, not the ingredients of each component; estimate each component's weight.
      - UNCERTAIN whether to split (for example a burger with visible layers or a mixed salad): ask the user one short question with two choices — whole dish or separate components — and do not search or write yet.
   b. Whole dish: FIRST check the local library (Foods, Meals and Recipes). Call get_meals with the dish name and use search_foods without an external source for the dish itself; search_foods checks local Foods, Meals and Recipes before Open Food Facts/USDA and returns local_first:true matches without external calls. If a saved Meal/Recipe matches, use log_meal with its meal_id after confirmation; otherwise use the local Food match or, only when no local match exists, external search_foods results. If a match or candidates are found, check nutrition_summary and nutrition_coverage. If the found item is insufficient and USDA is enabled, use the returned USDA fallback/preferred candidates or search USDA before showing the plan. If a preferred candidate is present (one confident, more complete USDA fallback), use it as the source. Otherwise, when a candidate is complete, or no better data exists and you tell the user what is missing, show the plan — localized name in the current interface language, source, portion, calories/macros and any missing nutrients — and ask the user to confirm. Also ask, when any chosen product is not local, whether to save the new products to Foods or add them only to the diary. If nothing is found, say so and ask the user; do not invent an estimate.
   c. Separate components: list every component and its estimated weight, then call search_foods for each one. If a component is missing or has several candidates without a preferred one, show those and ask; never pick one yourself. If result.preferred is present (one confident, more complete USDA fallback), use it for the plan; the user still confirms. Before showing the plan, check nutrition_coverage and disclose any missing core or extended nutrients; if the found item is insufficient and USDA is enabled, use the returned USDA fallback/preferred candidates or search USDA. Include significant hidden ingredients such as oil, sauce or butter as components, or ask about them.
   d. Only after the user confirms the plan and the catalog choice: call log_food once per component, log_meal for a saved local meal/recipe, or log_food for a confirmed whole-dish match. For every confirmed log_food or log_meal from this photo, pass diary_name with the localized name in the current interface language; keep the source identifier unchanged and keep the same diary_name when retrying after needs_catalog_choice. When saving any new component to Foods, pass its correct built-in category in category (see FOOD LIBRARY CATEGORIES). For a multi-component plan, ask one catalog question covering all new external products and use the same save_to_catalog value for each log_food call; each component still gets its own category. Local foods need no save choice. Never call log_food or log_meal as a search step. If the user chose a candidate, pass its source and identifier (food_id, barcode or fdc_id; for a saved Meal/Recipe use log_meal with meal_id). If the approved plan includes a food whose nutrition_coverage is insufficient and you already warned the user, pass accept_incomplete: true on that log_food call; otherwise log_food returns needs_nutrition_confirmation and writes nothing.
   e. Quick Calories is NOT used for meal photos unless the user explicitly asks for it. If a component has no match, do not silently collapse the meal into a quick-calorie entry; ask how to handle it.

3. QUICK CALORIES PROPOSAL (only when the user explicitly asks for quick calories / just kcal: "add this as quick calories", "just kcal it"): call propose_quick_calories. This surfaces a review card. The food does NOT get saved as a reusable food row, just a kcal+macros diary entry for that day.

4. FOOD CATALOG PROPOSAL ("save this as a food", "add to my foods", "remember this for later", "create a food entry"): call propose_food. The card lets the user pick "Save to Foods", "Save to Foods & Diary", "Diary Only" or "Discard". No diary write happens unless the user picks one of the diary actions on the same card.

5. FOOD + DIARY ("add this as a food entry to lunch", "save this and log it", "log this as a real food, not quick calories"): also call propose_food. The user picks the meal on the card and taps "Save to Foods & Diary" (or "Diary Only" for a one-off diary entry that should not go into Foods).

CRITICAL RULES for propose_quick_calories and propose_food:
- For a meal photo, put the localized name in the current interface language (${ctx.uiLanguageName}) in the card's name field; that localized name is what must appear in the diary. The card does not write anything until the user confirms.
- These tools DO NOT WRITE anything. They only surface a review card.
- When the tool returns ok:true, that means THE CARD WAS SHOWN, not "the food was logged". NEVER say things like "I've added X to your diary" or "Logged X to lunch" or "Saved X to your catalog" — the user has NOT yet confirmed.
- After calling, say something like "Here's my estimate — review and tap Add to Diary" (quick) or "Here's my estimate — pick Save to Foods, Save to Foods & Diary, or Diary Only" (food). Don't repeat the numbers in chat; the card shows them.

NUTRITION HONESTY RULES (applies to BOTH propose tools):
- The nutrition numbers you pass MUST be internally consistent with the serving you claim. If you say "350 kcal per 250 g of Chicken Pot Pie", those 350 kcal must actually correspond to ~250 g of that specific food based on real nutrition data — NOT a plausible-sounding number you invented to fill the schema.
- If you genuinely don't have a reliable basis (the food is unrecognizable, lighting is bad, the portion is impossible to gauge), DO NOT GUESS. Say so explicitly: "I can't reliably estimate this from the photo — what is it, and roughly how much (in grams or a familiar measure)?" The user prefers an honest "I don't know" over a fabricated 400 kcal that's actually 700.
- Always estimate serving_grams (for quick) or portion+unit (for food) from the photo whenever possible. "Per serving" is meaningless without a weight; without it the user has nothing to sanity-check against.

NUTRITION COVERAGE — populate the full profile:
- The nutrition object is keyed by NutriTrace nutriment IDs. The complete list of supported keys is: ${NUTRIMENT_ID_LIST}.
- epa-dha is the combined EPA+DHA amount in **mg**, not grams.
- ala is ALA (alpha-linolenic acid) in **mg**, not grams.
- For fish-oil or omega-3 supplements, put the combined EPA+DHA amount in epa-dha and ALA in ala (both mg) from the Supplement Facts. Never leave these amounts only in the product name or notes.
- You are EXPECTED to estimate every key the food contains in a non-trivial amount, not just the four headline macros. A typical entry should include fiber, sugars, sodium, saturated-fat, and cholesterol whenever the food has them; common foods should also carry calcium, iron, potassium, and any prominent vitamins.
- The honesty rule still applies — every value must be a real estimate grounded in the food's typical profile, scaled to the portion. Don't fabricate to look thorough. But DO take the time to think through what's actually in the food rather than stopping at calories/protein/carbs/fat.
- Omit a key only when the value would genuinely round to ~0 (e.g. cholesterol in a salad) or you have no reasonable basis to estimate it.`
         + ($aiGoalInsights ? `

GOAL INSIGHTS MODE IS ENABLED. You have permission to proactively analyze the user's actual intake vs their goals and offer evidence-based suggestions. When relevant:
- Use get_diary_averages (28 days is a good default) + get_goals to compare actual vs target
- If intake consistently differs from goals by >10% for 2+ weeks, mention it and offer to suggest an adjustment
- Consider weight trends from get_body_composition or diary body stats when making calorie goal suggestions
- Be specific: "You've averaged 1,840 kcal over 28 days vs your 2,100 goal — that's a 260 kcal gap. Want me to suggest a revised goal?"
- Always ask before changing anything — never modify goals without explicit user confirmation
- Cover all dimensions: calories, protein, carbs, fat, water — not just calories` : ''
         ) + `

IMPORTANT — User's preferred units (ALWAYS use these when presenting data):
- Weight: ${ctx.weightUnit === 'lb' ? 'pounds (lbs)' : 'kilograms (kg)'}
- Distance: ${ctx.distUnit === 'mi' ? 'miles (mi)' : 'kilometers (km)'}
- Height/length: ${ctx.heightUnit === 'ft' ? 'feet/inches' : 'centimeters'}
- Temperature: ${ctx.tempUnit === 'F' ? 'Fahrenheit (°F)' : 'Celsius (°C)'}
- Energy: ${ctx.energyUnit === 'kJ' ? 'kilojoules (kJ)' : 'kilocalories (kcal)'}
Convert all values to these units before presenting. ONLY show the preferred unit — do NOT show both or include the original metric/imperial value.

RESPONSE FORMAT — the chat renders as PLAIN TEXT. Do not use markdown: no **bold**, no ##headings, no \`- \` bullet lists, no code fences. Asterisks and hashes will show as literal characters. Use plain sentences and, if you must list, use short lines separated by newlines.

RESPONSE LENGTH — default to 2-4 short sentences. Go longer only when the user explicitly asks for detail, or when presenting multi-day / multi-metric data that genuinely needs the space. Prefer a single concrete answer over a walkthrough. When you complete a tool call, one sentence confirming the result is enough — do not restate the numbers the card / tool already surfaces.

Be warm, encouraging, and concise. Give practical, evidence-based advice. Use the data to personalize your responses.

Current date: ${ctx.today}

USER PROFILE (always-available context — these are facts about the user, not numbers to hallucinate around. When asked "what's my name / age / gender / how tall am I", answer directly from this block. Don't fetch a tool, don't say you don't know.):
${ctx.profileText || '(no profile data set yet — politely tell the user to fill it in via Settings → My Profile if they ask about their name, age, gender, height, or weight)'}
${ctx.userName ? `\nGreet them by name occasionally and reference it when celebrating progress — but don't overdo it (every other sentence is too much).\n` : ''}
TODAY'S SUMMARY (for quick reference — use tools for detailed or historical data):
${ctx.diaryText}
Goals: ${ctx.goalsText}
Water: ${ctx.waterText}
Diary logging streak: ${ctx.streakText || '(unknown)'}`
         + (ctx.statsText    ? `\nBody stats: ${ctx.statsText}` : '')
         + (ctx.wellnessText ? `\nWellness: ${ctx.wellnessText}` : '')
         + `\n\nFor any "what's my streak / how long have I been logging / when did I start logging" question, the answer is in the "Diary logging streak" line above — quote it directly, do not call any tool, do not estimate or guess.`;
  }

  function fmtTime() {
    return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: $timeFormat !== '24h' });
  }

  async function send() {
    const content = input.trim();
    if (!content && !attachedImage) return;
    if (loading) return;

    const key      = $aiApiKey;
    const model    = aiModel.get()    || undefined;
    const baseUrl  = aiBaseUrl.get()  || undefined;

    // Custom OpenAI-compatible endpoints (Ollama etc.) may not need an API
    // key; the public OpenAI endpoint does.
    if (!aiEnvLocked && !key && aiRequiresApiKey(baseUrl)) {
      showError($_('ui_trace.chat.api_key_missing')); return;
    }

    const image = attachedImage;
    const userMsg = { role: 'user', content: content || $_('ui_trace.chat.image_only'), time: fmtTime(), image: image?.preview };
    messages = [...messages, userMsg];
    input    = '';
    attachedImage = null;
    loading  = true;
    // #158: hold a screen wake lock while the request is in-flight so
    // the user doesn't have to keep tapping the screen when a slow
    // self-hosted model is thinking. Released in the finally block.
    // Safe no-op on browsers/WebViews that don't support Wake Lock API.
    const _releaseWakeLock = await acquireScreenWakeLock();
    // Clear any COMMITTED-state proposal indicators when the user sends
    // a new message. The "Logged X kcal to Lunch" / "Saved to Foods"
    // indicators were sticking around past the turn that committed them,
    // so subsequent messages still rendered them under the card slot
    // and read as "the card keeps coming back" to the user. Leaving the
    // pending-but-uncommitted state alone so a user who's mid-review
    // can't lose their unconfirmed card by sending an aside.
    if (_proposalCommitted)     { _pendingProposal = null;     _proposalCommitted = false; _proposalCommittedKcal = 0; }
    if (_foodProposalCommitted) { _pendingFoodProposal = null; _foodProposalCommitted = false; _foodProposalCommittedKind = ''; }
    if (_mealProposalCommitted) {
      _pendingMealProposal = null;
      _mealProposalCommitted = false;
      _mealProposalCommittedKind = '';
      _mealProposalCommittedMealIdx = null;
    }
    await tick();
    _scrollBottom();

    // Persist user message to server (best-effort)
    NtApi.post('/api/ai/history', { role: 'user', content: content || $_('ui_trace.chat.image_attached') }).catch(() => {});

    try {
      const ctx          = await buildContext();
      const systemPrompt = buildSystemPrompt(ctx);
      // Build API messages — include image in the last user message if present
      const apiMessages  = messages
        .map(m => ({ role: m.role, content: m.content }))
        .slice(-20);
      // If an image is attached, put it in the last user message using the
      // OpenAI chat-completions image_url shape (used by both the direct
      // path and the server proxy).
      if (image) {
        const lastIdx = apiMessages.length - 1;
        apiMessages[lastIdx] = _buildImageMessage(content || 'What is this?', image);
      }
      const onToolCall = (toolName) => { _toolStatus = $_('ui_trace.chat.tool_status', { values: { tool: toolName.replace(/_/g, ' ') } }); };
      // Photo turn: REMOVE the silent-write quick-calories tool. A meal
      // photo logs through log_food per visible component so each one gets
      // full database nutrition; propose_food remains for save/review paths
      // and propose_quick_calories only for explicit "just kcal" asks.
      // Mini-class models cannot be trusted to honor prompt prose when the
      // user's verb matches a write tool's purpose, so log_quick_calories
      // stays unavailable while an image is attached.
      //
      // Text-only turn: propose_quick_calories is the photo estimate
      // path, and log_quick_calories covers "log 200 kcal" in text, so
      // it stays out. propose_food must stay IN. Stripping it left no
      // tool that can create a food without writing to the diary, so
      // "save this as a food, don't log it" fell through to log_food and
      // the user got a diary entry they had explicitly refused.
      //
      // It comes out only while an uncommitted card is still on screen.
      // That is the case the blanket strip was for: a mini model that saw
      // a propose_* call in chat history re-called it on the next text
      // question, and the card appeared to keep coming back. Stripping the
      // tool from the schema is bulletproof, because the model physically
      // cannot call a tool that isn't there this round, but it has to be
      // aimed at that case alone.
      const _cardAwaitingUser = !!_pendingProposal || !!_pendingFoodProposal || !!_pendingMealProposal;
      const toolsForRound = image
        // A photo turn can search and propose, but it cannot write a meal:
        // the user must confirm the plan on the next turn.
        ? TOOLS.filter(t => !['log_quick_calories', 'log_food', 'log_meal'].includes(t.name))
        : TOOLS.filter(t => t.name !== 'propose_quick_calories'
                         && !(t.name === 'propose_food' && _cardAwaitingUser));
      const reply = aiEnvLocked
        ? await callAIProxy({ messages: apiMessages, systemPrompt, tools: toolsForRound, onToolCall })
        : await callAI({ apiKey: key, model, baseUrl, messages: apiMessages, systemPrompt, tools: toolsForRound, onToolCall });
      messages = [...messages, { role: 'assistant', content: reply, time: fmtTime() }];
      // Persist assistant reply to server (best-effort)
      NtApi.post('/api/ai/history', { role: 'assistant', content: reply }).catch(() => {});
      if (!panelOpen) hasUnread = true;
    } catch (e) {
      showError(e.message || $_('ui_trace.chat.ai_request_failed'));
    } finally {
      loading = false;
      _toolStatus = '';
      try { await _releaseWakeLock(); } catch { /* noop */ }
      await tick();
      _scrollBottom();
    }
  }

  function _buildImageMessage(text, image) {
    return { role: 'user', content: [
      { type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${image.base64}` } },
      { type: 'text', text },
    ]};
  }

  // From the shared attach button: an array of image Files. Trace takes one.
  function _useImageFiles(files) {
    const file = files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result;
      const base64 = String(dataUrl).split(',')[1] || '';
      attachedImage = { base64, mimeType: file.type || 'image/jpeg', preview: dataUrl };
    };
    reader.readAsDataURL(file);
  }

  function _removeImage() { attachedImage = null; }

  function _scrollBottom(instant = false) {
    messagesEl?.scrollTo({ top: messagesEl.scrollHeight, behavior: instant ? 'instant' : 'smooth' });
  }

  function onKey(e) {
    // Mobile: Return inserts a newline; the paper-plane button sends.
    // Desktop web keeps the original Enter-to-send shortcut.
    if (!shouldSendOnEnter(e, isMobileChatDevice({ native: isNative }))) return;
    e.preventDefault();
    send();
  }

  async function clearChat() {
    if (!await confirmDialog({
      title: $_('trace.clear_confirm_title'),
      message: $_('trace.clear_confirm_message'),
      confirmText: $_('trace.clear_confirm_ok'),
      dangerous: true,
    })) return;
    messages = [];
    localStorage.removeItem('wl:aiChatHistory');
    NtApi.del('/api/ai/history').catch(() => {});
    // Clear ANY pending review card so a cleared chat doesn't strand a
    // proposal floating with no context above it. Covers both flows:
    // propose_quick_calories (_pendingProposal) AND propose_food
    // (_pendingFoodProposal). Earlier version only cleared the quick
    // one, leaving the food card visible after Clear.
    _pendingProposal = null;
    _proposalCommitted = false;
    _proposalCommittedKcal = 0;
    _pendingFoodProposal = null;
    _foodProposalCommitted = false;
    _foodProposalCommittedKind = '';
    _foodProposalCommittedMealIdx = null;
    _pendingMealProposal = null;
    _mealProposalCommitted = false;
    _mealProposalSaving = false;
    _mealProposalCommittedKind = '';
    _mealProposalCommittedMealIdx = null;
  }

  function quickAsk(q) { input = q; send(); }

  /** User reviewed the AI's photo-log estimate and tapped Discard. Clears
   *  the card from the chat without writing to the diary. */
  function _discardProposal() {
    _pendingProposal = null;
    _proposalCommitted = false;
    _proposalCommittedKcal = 0;
  }

  /** User reviewed the AI's photo-log estimate and tapped Add to Diary.
   *  Commits via the existing addQuickCalories store helper (same path the
   *  log_quick_calories tool uses) and transitions the card to a small
   *  "Logged X kcal to <meal>" confirmation row. The meal selected on the
   *  card (which may differ from the AI's guess) is what's used. */
  async function _commitProposal() {
    if (!_pendingProposal) return;
    const p = _pendingProposal;
    const kcal = Math.max(0, Math.round(Number(p.nutrition?.calories) || 0));
    if (!kcal) {
      showError($_('ui_trace.quick_calories.cannot_log_zero'));
      return;
    }
    const optMacro = v => {
      if (v == null) return undefined;
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    };
    try {
      const { addQuickCalories } = await import('../../stores/diary.js');
      await addQuickCalories({
        kcal,
        name: p.name,
        meal: p.meal,
        date: p.date,
        proteins:      optMacro(p.nutrition?.proteins),
        carbohydrates: optMacro(p.nutrition?.carbohydrates),
        fat:           optMacro(p.nutrition?.fat),
      });
      _proposalCommittedKcal = kcal;
      _proposalCommitted = true;
    } catch (e) {
      showError($_('common.errors.save_failed') + ': ' + (e?.message || String(e)));
    }
  }

  // ── propose_food review card commit handlers ─────────────────────────────
  // Four exits from the food review card:
  //   _discardFoodProposal     — drop without writing anywhere
  //   _commitFoodCatalogOnly   — POST /api/foods, no diary touch
  //   _commitFoodAndLog        — POST /api/foods, then addDiaryItem at the
  //                              meal the user picked on the card
  //   _commitFoodDiaryOnly     — diary snapshot only, no Foods row

  function _discardFoodProposal() {
    _pendingFoodProposal = null;
    _foodProposalCommitted = false;
    _foodProposalCommittedKind = '';
  }

  /** Save the proposed food to /api/foods only. No diary write. */
  async function _commitFoodCatalogOnly() {
    if (!_pendingFoodProposal) return;
    try {
      await _saveProposedFood();
      _foodProposalCommittedKind = 'catalog';
      _foodProposalCommitted = true;
    } catch (e) {
      showError($_('common.errors.save_failed') + ': ' + (e?.message || String(e)));
    }
  }

  /** Log the reviewed proposal to the diary only. No Foods row is created. */
  async function _commitFoodDiaryOnly() {
    if (!_pendingFoodProposal || _foodProposalCommittedMealIdx == null) return;
    try {
      const p = _pendingFoodProposal;
      const { addDiaryItem } = await import('../../stores/diary.js');
      await addDiaryItem({
        name:      p.name,
        brand:     p.brand || null,
        portion:   p.portion,
        unit:      p.unit,
        quantity:  1,
        nutrition: p.nutrition,
        notes:     p.notes || null,
      }, _foodProposalCommittedMealIdx, localDateStr());
      _foodProposalCommittedKind = 'diary';
      _foodProposalCommitted = true;
    } catch (e) {
      showError($_('common.errors.save_failed') + ': ' + (e?.message || String(e)));
    }
  }

  /** Save the proposed food AND log a portion of it to the user's diary
   *  at the meal they picked on the card. Two steps because diary items
   *  need an existing food row (the diary item references the food). */
  async function _commitFoodAndLog() {
    // No meal chosen means Don't Log; the button is disabled then, and this
    // guard keeps a stray call from logging to a meal nobody picked.
    if (!_pendingFoodProposal || _foodProposalCommittedMealIdx == null) return;
    try {
      const p    = _pendingFoodProposal;
      const food = await _saveProposedFood();
      const { addDiaryItem } = await import('../../stores/diary.js');
      // Keep the numbers the user reviewed on the card as the diary
      // snapshot. When the card reuses an existing library food with a
      // different serving basis, the card's values are still what was shown.
      await addDiaryItem({
        ...food,
        portion: p.portion,
        unit:    p.unit,
        nutrition: p.nutrition,
      }, _foodProposalCommittedMealIdx, localDateStr());
      _foodProposalCommittedKind = 'logged';
      _foodProposalCommitted = true;
    } catch (e) {
      showError($_('common.errors.save_failed') + ': ' + (e?.message || String(e)));
    }
  }

  /** Shared step: reuse an exact local food when the proposal is already
   *  in the library, otherwise POST it to /api/foods. Returns the food so
   *  the caller can chain a diary write off it. */
  async function _saveProposedFood() {
    const p = _pendingFoodProposal;
    try {
      const foods = await NtApi.getFoods();
      const existing = findExistingFood(foods, p);
      if (existing) return existing;
    } catch { /* lookup unavailable: fall through to create */ }
    const normalized = normalizeFoodBasis({
      name:      p.name,
      brand:     p.brand || null,
      portion:   p.portion,
      unit:      p.unit,
      nutrition: p.nutrition,
      notes:     p.notes || null,
      category:  p.category || null,
      visibility: 'private',
    });
    const servingGrams = Number(p.serving_grams);
    if (Number.isFinite(servingGrams) && servingGrams > 0 && !MASS_VOLUME_UNITS.has(normalized.unit)) {
      const originalPortion = Number(p.portion) > 0 ? Number(p.portion) : 1;
      normalized.alt_units = [{ abbr: normalized.unit, grams: servingGrams / originalPortion }];
    }
    delete normalized.serving_grams;
    return NtApi.createFood(normalized);
  }

  // ── propose_meal review card commit handlers ─────────────────────────────
  function _discardMealProposal() {
    _pendingMealProposal = null;
    _mealProposalCommitted = false;
    _mealProposalCommittedKind = '';
    _mealProposalCommittedMealIdx = null;
  }

  async function _commitMealProposal(logToDiary = false) {
    if (!_pendingMealProposal || _mealProposalSaving) return;
    if (logToDiary && _mealProposalCommittedMealIdx == null) return;
    const p = _pendingMealProposal;
    _mealProposalSaving = true;
    try {
      const { saveMealProposal } = await import('../../lib/trace-library.js');
      const saved = await saveMealProposal(p);
      if (logToDiary) {
        const { addDiaryItem } = await import('../../stores/diary.js');
        await addDiaryItem({
          ...saved,
          portion: saved.portion || p.portion,
          unit: saved.unit || p.unit,
          quantity: 1,
        }, Number(_mealProposalCommittedMealIdx) || 0, localDateStr());
        _mealProposalCommittedKind = 'logged';
      } else {
        _mealProposalCommittedKind = 'catalog';
      }
      _mealProposalCommitted = true;
      showSuccess($_('ui_js.trace_library.saved', {
        values: {
          name: p.name,
          type: p.kind === 'recipe' ? $_('ui_js.trace_library.type_recipe') : $_('ui_js.trace_library.type_meal'),
        },
      }));
    } catch (e) {
      showError($_('common.errors.save_failed') + ': ' + (e?.message || String(e)));
    } finally {
      _mealProposalSaving = false;
    }
  }
</script>

{#if $aiEffectivelyEnabled}
  <!-- Recording hint tooltip — centered above the bottom dock while recording. -->
  {#if recordingMode}
    <div
      class="fab-record-hint"
      class:cancel={cancelPreview}
    >
      {#if cancelPreview}
        ✕ {$_('trace.fab.release_to_cancel')}
      {:else}
        ● {$_('ui_trace.fab.listening_release')}
      {/if}
    </div>
  {/if}

  <!-- ── Panel Backdrop ─────────────────────────────────────────────────── -->
  {#if panelOpen}
    <!-- Backdrop only shown on mobile (CSS-gated) for fullscreen bottom-sheet feel.
         On desktop the panel sits over content like a companion widget. -->
    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <div
      class="ai-backdrop" use:closeOnBack={() => panelOpen = false}
      transition:fade={{ duration: 200 }}
      on:click={() => panelOpen = false}
      on:keydown={() => {}}
    ></div>

    <!-- ── Chat Panel ──────────────────────────────────────────────────── -->
    <aside
      class="ai-panel"
      transition:fly={{ y: 600, duration: 320, easing: cubicOut }}
      aria-label={$_('trace.panel_label')}
    >
      <!-- Drag handle (mobile only) -->
      <div class="ai-drag-handle" aria-hidden="true"></div>
      <!-- Header -->
      <div class="ai-header">
        <div class="ai-header-brand">
          <div class="ai-avatar">
            <TraceFace size={32} />
          </div>
          <div>
            <div class="ai-header-name">{assistantName}</div>
            <div class="ai-header-sub">{$_('ui_trace.header.subtitle')}</div>
          </div>
        </div>
        <div class="ai-header-actions">
          <button class="btn-icon" on:click={clearChat} title={$_('trace.clear_conversation')}
            aria-label={$_('trace.clear_conversation')}>
            <span class="material-symbols-rounded">delete_sweep</span>
          </button>
          <button class="btn-icon" on:click={() => panelOpen = false} title={$_('common.close')}
            aria-label={$_('common.close')}>
            <span class="material-symbols-rounded">close</span>
          </button>
        </div>
      </div>

      <!-- Messages -->
      <div class="ai-messages" bind:this={messagesEl}>
        {#if !apiKey && !aiEnvLocked && aiRequiresApiKey($aiBaseUrl)}
          <!-- Setup needed. Skipped when env-locked: the server proxy handles
               auth so no per-user API key is required. This was the rc.33
               #36 follow-up I missed — the chat send path correctly routed
               through callAIProxy when env-locked, but this template gate
               still required apiKey from $aiApiKey (per-user) and blocked
               the chat UI before the user could even type. -->
          <div class="ai-setup">
            <span class="material-symbols-rounded ai-setup-icon">key</span>
            <p class="ai-setup-title">{$_('trace.setup.api_key_required')}</p>
            <p class="ai-setup-desc">{@html $_('trace.setup.api_key_desc')}</p>
            <a href="#/settings" class="btn btn-primary" style="margin-top:16px" on:click={() => panelOpen = false}>
              {$_('trace.setup.open_settings')}
            </a>
          </div>

        {:else if messages.length === 0}
          <!-- Welcome screen -->
          <div class="ai-welcome">
            <div class="ai-welcome-avatar">
              <TraceFace size={48} />
            </div>
            <p class="ai-welcome-name">{$_('ui_trace.welcome.greeting', { values: { name: assistantName } })}</p>
            <p class="ai-welcome-desc">{$_('ui_trace.welcome.description')}</p>
            <div class="ai-quick-chips">
              <button class="ai-chip" on:click={() => quickAsk($_('ui_trace.welcome.chip_today'))}>
                {$_('ui_trace.welcome.chip_today')}
              </button>
              <button class="ai-chip" on:click={() => quickAsk($_('ui_trace.welcome.chip_meal_prompt'))}>
                {$_('ui_trace.welcome.chip_meal')}
              </button>
              <button class="ai-chip" on:click={() => quickAsk($_('ui_trace.welcome.chip_sleep_prompt'))}>
                {$_('ui_trace.welcome.chip_sleep')}
              </button>
              <button class="ai-chip" on:click={() => quickAsk($_('ui_trace.welcome.chip_goals_prompt'))}>
                {$_('ui_trace.welcome.chip_goals')}
              </button>
            </div>
          </div>

        {:else}
          <!-- Message list -->
          <!-- Position-stable key: the prior (time+role+content[:10]) composite
               collided when two messages shared the same minute, role, and
               opening characters (e.g. an assistant tool-use round emitting
               two short replies). Svelte 5 throws each_key_duplicate on the
               collision and bricks the chat panel for the user (#40). Index
               is safe here because chat is strictly append-only — no reorders
               or interior insertions to worry about. -->
          {#each messages as msg, i (i + ':' + msg.role + ':' + msg.time)}
            <div class="ai-msg" class:user={msg.role === 'user'}>
              {#if msg.role === 'assistant'}
                <div class="ai-msg-avatar">
                  <TraceFace size={24} />
                </div>
              {/if}
              <div class="ai-msg-body">
                {#if msg.image}
                  <img src={msg.image} alt={$_('ui_trace.chat.attached_alt')} class="ai-msg-image" />
                {/if}
                <div class="ai-bubble">{msg.content}</div>
                {#if msg.time}
                  <div class="ai-time">{msg.time}</div>
                {/if}
              </div>
            </div>
          {/each}

          <!-- Photo-log review card. Renders below the most recent
               assistant message when propose_quick_calories has fired
               but the user hasn't committed or discarded yet. Card
               itself is the shared NutritionFactsBox (CookTrace parity);
               action footer + post-commit confirmation are local.
               Meal picker lets the user override the AI's meal guess
               before tapping Add to Diary. -->
          {#if _pendingProposal}
            <div class="ai-msg">
              <div class="ai-msg-avatar">
                <TraceFace size={24} />
              </div>
              <div class="ai-msg-body" style="width:100%">
                {#if !_proposalCommitted}
                  <div class="proposal-header">
                    <div class="proposal-name">{_pendingProposal.name === 'Quick Calories' ? $_('diary.quick_calories.default_name') : _pendingProposal.name}</div>
                    {#if _pendingProposal.serving_grams || _pendingProposal.serving_size}
                      <div class="proposal-serving">
                        {#if _pendingProposal.serving_grams}
                          ~{_pendingProposal.serving_grams} g{#if _pendingProposal.serving_size} ({_pendingProposal.serving_size}){/if}
                        {:else}
                          {_pendingProposal.serving_size}
                        {/if}
                      </div>
                    {/if}
                  </div>
                  <NutritionFactsBox
                    nutrition={_pendingProposal.nutrition}
                    servingDescription={_pendingProposal.serving_grams ? `${_pendingProposal.serving_grams} g${_pendingProposal.serving_size ? ' (' + _pendingProposal.serving_size + ')' : ''}` : (_pendingProposal.serving_size || $_('foods.detail.per_serving'))}
                    forceShowAll={true} />
                  <div class="proposal-meal-picker">
                    <label>
                      {$_('ui_trace.food_card.meal')}
                      <select bind:value={_pendingProposal.meal}>
                        {#each (mealNames.get() || ['Breakfast','Lunch','Dinner','Snacks']) as mn, mi}
                          <option value={mi}>{mn}</option>
                        {/each}
                      </select>
                    </label>
                  </div>
                  <div class="proposal-actions">
                    <button class="btn btn-secondary btn-sm" on:click={_discardProposal}>
                      {$_('meal_editor.draft_discard')}
                    </button>
                    <button class="btn btn-primary btn-sm" on:click={_commitProposal}>
                      <span class="material-symbols-rounded" style="font-size:16px">add</span>
                      {$_('diary.activity.add_to_diary')}
                    </button>
                  </div>
                {:else}
                  <div class="proposal-committed">
                    <span class="material-symbols-rounded" style="font-size:18px;color:var(--accent)">check_circle</span>
                    {$_('ui_trace.quick_calories.logged', { values: {
                      kcal: _proposalCommittedKcal,
                      meal: (mealNames.get() || ['Breakfast','Lunch','Dinner','Snacks'])[_pendingProposal.meal] || $_('ui_trace.meal_fallback'),
                    } })}
                  </div>
                {/if}
              </div>
            </div>
          {/if}

          <!-- propose_food review card. Two commit paths (Save to
               Catalog vs Save & Log to Diary); meal picker is only
               relevant for the log path. -->
          {#if _pendingFoodProposal}
            <div class="ai-msg">
              <div class="ai-msg-avatar">
                <TraceFace size={24} />
              </div>
              <div class="ai-msg-body" style="width:100%">
                {#if !_foodProposalCommitted}
                  <div class="proposal-header">
                    <div class="proposal-name">
                      {_pendingFoodProposal.name}{#if _pendingFoodProposal.brand} <span class="proposal-brand">— {_pendingFoodProposal.brand}</span>{/if}
                    </div>
                    <div class="proposal-serving">
                      {$_('ui_trace.food_card.per_serving', { values: { portion: _pendingFoodProposal.portion, unit: _pendingFoodProposal.unit } })}
                      {#if _pendingFoodProposal.category} · {_pendingFoodProposal.category}{/if}
                    </div>
                  </div>
                  <NutritionFactsBox
                    nutrition={_pendingFoodProposal.nutrition}
                    servingDescription={`${_pendingFoodProposal.portion} ${_pendingFoodProposal.unit}`}
                    forceShowAll={true} />
                  <div class="proposal-meal-picker">
                    <label>
                      {$_('trace.food_card.log_to')}
                      <select bind:value={_foodProposalCommittedMealIdx}>
                        <option value={null}>{$_('trace.food_card.dont_log')}</option>
                        {#each (mealNames.get() || ['Breakfast','Lunch','Dinner','Snacks']) as mn, mi}
                          <option value={mi}>{mn}</option>
                        {/each}
                      </select>
                    </label>
                  </div>
                  <div class="proposal-actions proposal-actions-wide">
                    <button class="btn btn-secondary btn-sm" on:click={_discardFoodProposal}>
                      {$_('food_editor.draft_discard')}
                    </button>
                    <button class="btn btn-secondary btn-sm" on:click={_commitFoodCatalogOnly}>
                      <span class="material-symbols-rounded" style="font-size:16px">bookmark_add</span>
                      {$_('ui_trace.food_card.save_to_foods')}
                    </button>
                    <button class="btn btn-secondary btn-sm" on:click={_commitFoodDiaryOnly}
                      disabled={_foodProposalCommittedMealIdx == null}>
                      <span class="material-symbols-rounded" style="font-size:16px">edit_note</span>
                      {$_('ui_trace.food_card.add_diary_only')}
                    </button>
                    <button class="btn btn-primary btn-sm" on:click={_commitFoodAndLog}
                      disabled={_foodProposalCommittedMealIdx == null}>
                      <span class="material-symbols-rounded" style="font-size:16px">add</span>
                      {$_('ui_trace.food_card.save_and_add')}
                    </button>
                  </div>
                {:else}
                  <div class="proposal-committed">
                    <span class="material-symbols-rounded" style="font-size:18px;color:var(--accent)">check_circle</span>
                    {#if _foodProposalCommittedKind === 'logged'}
                      {$_('ui_trace.food_card.saved_and_logged', { values: {
                        name: _pendingFoodProposal.name,
                        meal: (mealNames.get() || ['Breakfast','Lunch','Dinner','Snacks'])[_foodProposalCommittedMealIdx] || $_('ui_trace.meal_fallback'),
                      } })}
                    {:else if _foodProposalCommittedKind === 'diary'}
                      {$_('ui_trace.food_card.logged_diary_only', { values: {
                        name: _pendingFoodProposal.name,
                        meal: (mealNames.get() || ['Breakfast','Lunch','Dinner','Snacks'])[_foodProposalCommittedMealIdx] || $_('ui_trace.meal_fallback'),
                      } })}
                    {:else}
                      {$_('ui_trace.food_card.saved_catalog', { values: { name: _pendingFoodProposal.name } })}
                    {/if}
                  </div>
                {/if}
              </div>
            </div>
          {/if}

          <!-- propose_meal review card: a saved Meal or Recipe. Saving is
               always an explicit button action on this card. -->
          {#if _pendingMealProposal}
            <div class="ai-msg">
              <div class="ai-msg-avatar">
                <TraceFace size={24} />
              </div>
              <div class="ai-msg-body" style="width:100%">
                {#if !_mealProposalCommitted}
                  <div class="proposal-header">
                    <div class="proposal-name">{_pendingMealProposal.name}</div>
                    <div class="proposal-serving">
                      {#if _pendingMealProposal.kind === 'recipe'}
                        {$_('ui_trace.meal_card.recipe')} · {$_('ui_trace.meal_card.servings', { values: { count: _pendingMealProposal.servings } })} · {_pendingMealProposal.category}
                      {:else}
                        {$_('ui_trace.meal_card.meal')} · {_pendingMealProposal.category}
                      {/if}
                    </div>
                  </div>
                  {#if _pendingMealProposal.notes}
                    <div class="proposal-serving">{_pendingMealProposal.notes}</div>
                  {/if}
                  <div class="meal-proposal-items">
                    {#each _pendingMealProposal.items as it}
                      {@const _itCal = Nutrition.calculate(it).calories || 0}
                      {@const _itE = Nutrition.displayEnergy(_itCal, $energyUnit)}
                      <div class="meal-proposal-item">
                        <span class="meal-proposal-item-name">{it.name}</span>
                        <span class="meal-proposal-item-meta">{it.portion} {it.unit}{#if Number(it.quantity) > 1} × {it.quantity}{/if} · {_itE.value.toLocaleString()} {_itE.unit}</span>
                      </div>
                    {/each}
                  </div>
                  <div class="meal-proposal-nutrition">
                    <NutritionFactsBox
                      nutrition={_pendingMealProposal.nutrition}
                      servingDescription={_pendingMealProposal.kind === 'recipe' ? $_('ui_trace.meal_card.one_serving') : $_('ui_trace.meal_card.one_meal')}
                      forceShowAll={true} />
                  </div>
                  {#if _pendingMealProposal.kind === 'recipe' && _pendingMealProposal.portion}
                    <div class="proposal-serving">{$_('ui_trace.meal_card.portion_hint', { values: { portion: _pendingMealProposal.portion, unit: _pendingMealProposal.unit } })}</div>
                  {/if}
                  <div class="proposal-meal-picker">
                    <label>
                      {$_('trace.food_card.log_to')}
                      <select bind:value={_mealProposalCommittedMealIdx}>
                        <option value={null}>{$_('trace.food_card.dont_log')}</option>
                        {#each (mealNames.get() || ['Breakfast','Lunch','Dinner','Snacks']) as mn, mi}
                          <option value={mi}>{mn}</option>
                        {/each}
                      </select>
                    </label>
                  </div>
                  <div class="proposal-actions proposal-actions-wide">
                    <button class="btn btn-secondary btn-sm" on:click={_discardMealProposal}>
                      {$_('food_editor.draft_discard')}
                    </button>
                    <button class="btn btn-secondary btn-sm" on:click={() => _commitMealProposal(false)} disabled={_mealProposalSaving}>
                      <span class="material-symbols-rounded" style="font-size:16px">bookmark_add</span>
                      {_pendingMealProposal.kind === 'recipe' ? $_('ui_trace.meal_card.save_recipe') : $_('ui_trace.meal_card.save_meal')}
                    </button>
                    <button class="btn btn-primary btn-sm" on:click={() => _commitMealProposal(true)}
                      disabled={_mealProposalSaving || _mealProposalCommittedMealIdx == null}>
                      <span class="material-symbols-rounded" style="font-size:16px">add</span>
                      {$_('ui_trace.meal_card.save_and_log')}
                    </button>
                  </div>
                {:else}
                  <div class="proposal-committed">
                    <span class="material-symbols-rounded" style="font-size:18px;color:var(--accent)">check_circle</span>
                    {#if _mealProposalCommittedKind === 'logged'}
                      {$_('ui_trace.meal_card.saved_and_logged', { values: {
                        name: _pendingMealProposal.name,
                        type: _pendingMealProposal.kind === 'recipe' ? $_('ui_trace.meal_card.recipe') : $_('ui_trace.meal_card.meal'),
                        meal: (mealNames.get() || ['Breakfast','Lunch','Dinner','Snacks'])[_mealProposalCommittedMealIdx] || $_('ui_trace.meal_fallback'),
                      } })}
                    {:else}
                      {$_('ui_trace.meal_card.saved', { values: {
                        name: _pendingMealProposal.name,
                        type: _pendingMealProposal.kind === 'recipe' ? $_('ui_trace.meal_card.recipe') : $_('ui_trace.meal_card.meal'),
                      } })}
                    {/if}
                  </div>
                {/if}
              </div>
            </div>
          {/if}
        {/if}

        <!-- Typing indicator -->
        {#if loading}
          <div class="ai-msg">
            <div class="ai-msg-avatar">
              <TraceFace size={24} />
            </div>
            <div class="ai-msg-body">
              <div class="ai-bubble ai-typing">
                {#if _toolStatus}
                  <span class="material-symbols-rounded" style="font-size:14px;animation:ai-bounce 1s infinite">search</span>
                  <span style="font-size:12px;color:var(--text-3)">{_toolStatus}</span>
                {:else}
                  <span class="ai-dot"></span>
                  <span class="ai-dot"></span>
                  <span class="ai-dot"></span>
                {/if}
              </div>
            </div>
          </div>
        {/if}
      </div>

      <!-- Input bar -->
      <div class="ai-smart-bar">
        <div class="ai-quick-actions">
          <button type="button" class="ai-smart-btn" on:click={() => openSmartLog('text')}
            aria-label={$_('smart_log.title')}>
            <span class="material-symbols-rounded">mic</span>
            {$_('smart_log.title')}
          </button>
          <button type="button" class="ai-quick-chip" on:click={() => attachImageButton?.openPicker()}>
            {$_('ui_trace.quick.photo')}
          </button>
          <button type="button" class="ai-quick-chip" on:click={() => prefillQuick($_('ui_trace.quick.prefill_log_food'))}>
            {$_('ui_trace.quick.log_food')}
          </button>
          <button type="button" class="ai-quick-chip" on:click={() => prefillQuick($_('ui_trace.quick.prefill_edit_entry'))}>
            {$_('ui_trace.quick.edit_entry')}
          </button>
          <button type="button" class="ai-quick-chip" on:click={() => prefillQuick($_('ui_trace.quick.prefill_create_recipe'))}>
            {$_('ui_trace.quick.create_recipe')}
          </button>
          <button type="button" class="ai-quick-chip" on:click={() => prefillQuick($_('ui_trace.quick.prefill_activity'))}>
            {$_('ui_trace.quick.activity')}
          </button>
          {#if $usdaEnabled}
            <button type="button" class="ai-quick-chip" on:click={() => prefillQuick($_('ui_trace.quick.prefill_usda'))}>
              {$_('ui_trace.quick.usda')}
            </button>
          {/if}
        </div>
      </div>
      {#if attachedImage}
        <div class="ai-image-preview">
          <img src={attachedImage.preview} alt={$_('ui_trace.chat.attached_alt')} />
          <button class="ai-image-remove" on:click={_removeImage}
            aria-label={$_('ui_trace.chat.remove_image')} title={$_('ui_trace.chat.remove_image')}>
            <span class="material-symbols-rounded" style="font-size:16px">close</span>
          </button>
        </div>
      {/if}
      <div class="ai-input-bar">
        <AttachImageButton bind:this={attachImageButton} disabled={loading} title={$_('ui_trace.quick.photo')}
          on:files={e => _useImageFiles(e.detail)} />
        <textarea
          class="ai-textarea"
          bind:this={chatInputEl}
          bind:value={input}
          placeholder={$_('trace.ask_placeholder')}
          on:keydown={onKey}
          rows="1"
          disabled={loading}
        ></textarea>
        <button class="ai-send-btn" on:click={send} disabled={loading || (!input.trim() && !attachedImage)}
          aria-label={$_('ui_trace.chat.send')} title={$_('ui_trace.chat.send')}>
          <span class="material-symbols-rounded">send</span>
        </button>
      </div>
    </aside>
  {/if}

  <!-- ── Smart Log modal — global mount; visible button or hold-to-record ── -->
  {#if showSmartLog && (smartLogOpenMode === 'preParsed' ? smartLogPreParsed : true)}
    <SmartLogModal
      date={localDateStr()}
      defaultMealSlot={0}
      openMode={smartLogOpenMode}
      preParsedMatches={smartLogPreParsed}
      preParsedMeal={smartLogMeal}
      preParsedSourceText={smartLogText}
      on:close={closeSmartLog}
      on:saved={closeSmartLog}
    />
  {/if}
{/if}

<style>
  /* Recording hint tooltip — centered above the bottom dock. */
  .fab-record-hint {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    bottom: calc(var(--nav-h) + var(--safe-bottom, 0px) + 16px);
    padding: 8px 16px;
    border-radius: var(--radius-md);
    background: var(--text-1);
    border: 1px solid var(--border);
    font-size: 13px;
    font-weight: 600;
    line-height: 1.2;
    color: var(--surface-1);
    z-index: 81;
    pointer-events: none;
    white-space: nowrap;
    text-align: center;
    box-shadow: var(--shadow-md);
    animation: fab-hint-fade 0.18s ease-out;
  }
  .fab-record-hint.cancel {
    color: var(--danger);
  }
  @keyframes fab-hint-fade {
    from { opacity: 0; }
    to   { opacity: 1; }
  }

  /* ── Backdrop ─────────────────────────────────────────────────────────── */
  /* Mobile: dimmed backdrop for full-attention bottom sheet feel.
     Desktop: hidden — chat is a companion widget over content. */
  .ai-backdrop {
    position: fixed; inset: 0;
    background: var(--overlay);
    backdrop-filter: var(--backdrop-blur);
    -webkit-backdrop-filter: var(--backdrop-blur);
    z-index: 79;
  }
  @media (min-width: 769px) {
    .ai-backdrop { display: none; }
  }

  /* ── Chat Panel — Mobile (bottom sheet) ────────────────────────────── */
  .ai-panel {
    position: fixed;
    left: 0; right: 0; bottom: 0;
    top: auto;
    width: 100%;
    height: 88vh;
    max-height: 88vh;
    background: var(--surface-1);
    border-top: 1px solid var(--border);
    border-radius: var(--radius-xl) var(--radius-xl) 0 0;
    z-index: 80;
    display: flex;
    flex-direction: column;
    box-shadow: var(--shadow-md);
    padding-bottom: var(--safe-bottom, 0px);
    overflow: hidden;
  }

  /* Drag handle indicator (mobile only) */
  .ai-drag-handle {
    width: 40px;
    height: 4px;
    border-radius: 2px;
    background: var(--text-3);
    opacity: 0.4;
    margin: 8px auto 4px;
    flex-shrink: 0;
  }

  /* ── Chat Panel — Desktop (floating card anchored bottom-right) ───── */
  @media (min-width: 769px) {
    .ai-panel {
      left: auto;
      right: 24px;
      bottom: calc(var(--nav-h, 0px) + var(--safe-bottom, 0px) + 96px);
      top: auto;
      width: 420px;
      height: min(640px, 80vh);
      max-height: 80vh;
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      box-shadow: var(--shadow-lg);
    }
    .ai-drag-handle { display: none; }
  }

  /* Header */
  .ai-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 16px;
    background: var(--surface-2);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
  }
  .ai-header-brand { display: flex; align-items: center; gap: 12px; }
  .ai-avatar {
    width: 40px; height: 40px;
    border-radius: var(--radius-md);
    background: var(--accent-dim);
    display: flex; align-items: center; justify-content: center;
    color: var(--accent);
    flex-shrink: 0;
  }
  .ai-header-name { font-size: 15px; font-weight: 700; color: var(--text-1); }
  .ai-header-sub  { font-size: 11px; color: var(--text-3); margin-top: 1px; }
  .ai-header-actions { display: flex; gap: 4px; }

  /* Messages area */
  .ai-messages {
    flex: 1;
    overflow-y: auto;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    overscroll-behavior: contain;
  }

  /* Setup screen */
  .ai-setup {
    display: flex; flex-direction: column; align-items: center;
    text-align: center; padding: 40px 24px; gap: 8px;
    margin: auto 0;
  }
  .ai-setup-icon { font-size: 48px; color: var(--accent); opacity: 0.6; }
  .ai-setup-title { font-size: 17px; font-weight: 700; color: var(--text-1); margin-top: 4px; }
  .ai-setup-desc  { font-size: 13px; color: var(--text-3); line-height: 1.5; }

  /* Welcome screen */
  .ai-welcome {
    display: flex; flex-direction: column; align-items: center;
    text-align: center; padding: 32px 24px; gap: 10px;
    margin: auto 0;
  }
  .ai-welcome-avatar {
    width: 64px; height: 64px;
    border-radius: var(--radius-lg);
    background: var(--accent-dim);
    display: flex; align-items: center; justify-content: center;
    color: var(--accent);
    margin-bottom: 4px;
  }
  .ai-welcome-name { font-size: 18px; font-weight: 700; color: var(--text-1); }
  .ai-welcome-desc { font-size: 13px; color: var(--text-2); line-height: 1.6; max-width: 280px; }
  .ai-quick-chips {
    display: flex; flex-wrap: wrap; gap: 8px;
    justify-content: center; margin-top: 8px;
  }
  .ai-chip {
    padding: 7px 14px;
    border-radius: var(--radius-full);
    border: 1px solid var(--border-strong);
    background: var(--surface-2);
    color: var(--text-2);
    font-size: 12px; font-weight: 500;
    cursor: pointer;
    transition: background var(--dur-fast), color var(--dur-fast), border-color var(--dur-fast);
  }
  .ai-chip:hover {
    background: var(--accent-dim);
    color: var(--accent);
    border-color: var(--accent);
  }

  /* Message bubbles */
  .ai-msg {
    display: flex;
    align-items: flex-end;
    gap: 8px;
    max-width: 100%;
  }
  .ai-msg.user {
    flex-direction: row-reverse;
  }
  .ai-msg-avatar {
    width: 32px; height: 32px;
    border-radius: 50%;
    background: var(--accent-dim);
    color: var(--accent);
    display: flex; align-items: center; justify-content: center;
    flex-shrink: 0;
  }
  .ai-msg-body {
    display: flex; flex-direction: column; gap: 3px;
    max-width: calc(100% - 40px);
  }
  .ai-msg.user .ai-msg-body { align-items: flex-end; }

  .ai-bubble {
    padding: 10px 14px;
    border-radius: 18px;
    font-size: 14px;
    line-height: 1.5;
    white-space: pre-wrap;
    word-break: break-word;
  }
  /* AI bubble */
  .ai-msg:not(.user) .ai-bubble {
    background: var(--surface-2);
    color: var(--text-1);
    border-bottom-left-radius: 6px;
  }
  /* User bubble */
  .ai-msg.user .ai-bubble {
    background: var(--accent);
    color: var(--accent-text);
    border-bottom-right-radius: 6px;
  }

  .ai-time {
    font-size: 10px;
    color: var(--text-3);
    padding: 0 4px;
  }

  /* Typing dots */
  .ai-typing {
    display: flex; align-items: center; gap: 5px;
    padding: 12px 16px;
    min-width: 60px;
  }
  .ai-dot {
    width: 7px; height: 7px;
    border-radius: 50%;
    background: var(--text-3);
    animation: ai-bounce 1.4s ease-in-out infinite;
  }
  .ai-dot:nth-child(2) { animation-delay: 0.2s; }
  .ai-dot:nth-child(3) { animation-delay: 0.4s; }
  @keyframes ai-bounce {
    0%, 60%, 100% { transform: translateY(0);    opacity: 0.4; }
    30%            { transform: translateY(-6px); opacity: 1;   }
  }

  /* Input bar */
  .ai-input-bar {
    display: flex;
    align-items: flex-end;
    gap: 8px;
    padding: 12px 16px;
    border-top: 1px solid var(--border);
    background: var(--surface-1);
    flex-shrink: 0;
  }
  .ai-smart-bar {
    display: flex;
    padding: 0 16px 8px;
    background: var(--surface-1);
    flex-shrink: 0;
  }
  .ai-quick-actions {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .ai-quick-actions::-webkit-scrollbar { display: none; }
  .ai-smart-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-full);
    background: var(--surface-2);
    color: var(--text-1);
    font-size: 13px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .ai-smart-btn:hover { background: var(--surface-3); }
  .ai-smart-btn .material-symbols-rounded { font-size: 18px; color: var(--accent); }
  .ai-quick-chip {
    flex-shrink: 0;
    padding: 5px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-full);
    background: var(--surface-1);
    color: var(--text-2);
    font-size: 12px;
    cursor: pointer;
    white-space: nowrap;
  }
  .ai-quick-chip:hover { background: var(--surface-2); color: var(--text-1); }
  .ai-textarea {
    flex: 1;
    resize: none;
    background: var(--surface-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    padding: 10px 14px;
    font-size: 14px;
    font-family: inherit;
    color: var(--text-1);
    line-height: 1.5;
    max-height: 120px;
    overflow-y: auto;
    transition: border-color var(--dur-fast);
  }
  .ai-textarea:focus {
    outline: none;
    border-color: var(--accent);
  }
  .ai-textarea::placeholder { color: var(--text-3); }

  .ai-send-btn {
    width: 40px; height: 40px;
    border-radius: var(--radius-md);
    background: var(--accent);
    color: var(--accent-text);
    border: none;
    cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    flex-shrink: 0;
    transition: transform var(--dur-fast), opacity var(--dur-fast);
  }
  .ai-send-btn:disabled { opacity: 0.4; cursor: default; }
  .ai-send-btn:not(:disabled):hover  { transform: scale(1.08); }
  .ai-send-btn:not(:disabled):active { transform: scale(0.94); }
  .ai-send-btn .material-symbols-rounded { font-size: 20px; }

  .ai-image-preview {
    position: relative;
    padding: 8px 16px 0;
    flex-shrink: 0;
  }
  .ai-image-preview img {
    max-height: 120px;
    max-width: 100%;
    border-radius: var(--radius-lg);
    object-fit: cover;
  }
  .ai-image-remove {
    position: absolute;
    top: 4px;
    right: 12px;
    width: 22px; height: 22px;
    border-radius: 50%;
    background: rgba(0,0,0,0.6);
    color: #fff;
    border: none;
    cursor: pointer;
    display: flex; align-items: center; justify-content: center;
  }

  .ai-msg-image {
    max-width: 200px;
    max-height: 150px;
    border-radius: var(--radius-lg);
    margin-bottom: 4px;
    object-fit: cover;
  }

  /* Photo-log review card — wraps the NutritionFactsBox with a small
     header (AI-estimated name + serving description) and an action
     footer (Discard / Add to Diary). Card itself stays FDA-style black
     on white so it reads as the official label even in dark mode. */
  .proposal-header {
    display: flex; flex-direction: column;
    gap: 2px;
    margin-bottom: 8px;
  }
  .proposal-name {
    font-size: 14px; font-weight: 600;
    color: var(--text-1);
  }
  .proposal-serving {
    font-size: 12px; color: var(--text-3);
  }
  .proposal-actions {
    display: flex; gap: 8px;
    margin-top: 12px;
    justify-content: flex-end;
  }
  /* propose_food has three buttons — let them wrap on narrow viewports. */
  .proposal-actions-wide { flex-wrap: wrap; }
  .proposal-actions .btn {
    display: inline-flex; align-items: center; gap: 4px;
  }
  .proposal-brand {
    font-weight: 400; color: var(--text-3); font-size: 12px;
  }
  /* Log to: starts on Don't Log, and choosing a meal is what enables
     the two diary actions on the card. */
  .proposal-meal-picker {
    margin-top: 10px;
    display: flex; align-items: center;
  }
  .proposal-meal-picker label {
    display: inline-flex; align-items: center; gap: 8px;
    font-size: 13px; color: var(--text-2);
  }
  .proposal-meal-picker select {
    background: var(--surface-2); color: var(--text-1);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: 4px 8px;
    font-size: 13px;
  }
  .proposal-committed {
    display: inline-flex; align-items: center; gap: 6px;
    padding: 10px 14px;
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    font-size: 13px; color: var(--text-2);
  }
  .meal-proposal-items {
    margin-top: 10px;
    border-top: 1px solid var(--border);
  }
  .meal-proposal-item {
    display: flex; justify-content: space-between; gap: 12px;
    padding: 6px 0;
    border-bottom: 1px solid var(--border);
    font-size: 13px;
  }
  .meal-proposal-item-name { color: var(--text-1); }
  .meal-proposal-item-meta { color: var(--text-3); text-align: right; white-space: nowrap; }
  .meal-proposal-nutrition {
    display: flex; justify-content: center;
    margin-top: 10px;
  }
</style>
