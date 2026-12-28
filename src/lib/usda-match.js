// Pure matching helpers for Trace's USDA food search. No DOM/IndexedDB imports.
import { parseAltUnits, unitToGrams, unitSystem } from './units.js';

export const USDA_TYPE_ORDER = [
  'Foundation', 'SR Legacy', 'Survey (FNDDS)', 'Branded', 'Experimental',
];

const UNIT_WORDS = new Set([
  'g', 'gram', 'grams', 'kg', 'mg', 'ml', 'l', 'liter', 'liters', 'litre', 'litres',
  'oz', 'ounce', 'ounces', 'lb', 'lbs', 'pound', 'pounds', 'cup', 'cups', 'tsp',
  'tbsp', 'tablespoon', 'tablespoons', 'teaspoon', 'teaspoons', 'piece', 'pieces',
  'pc', 'pcs', 'slice', 'slices', 'serving', 'servings', 'bottle', 'bottles', 'can',
  'cans', 'fl', 'fluid',
]);
const FILLER_WORDS = new Set(['a', 'an', 'the', 'of', 'and', 'or']);

export function normalizeName(value) {
  return String(value ?? '').toLowerCase().trim().replace(/\s+/g, ' ');
}

function wordTokens(value) {
  const raw = normalizeName(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!raw) return [];
  const out = [];
  for (let w of raw.split(' ')) {
    if (/^\d+(?:[.,]\d+)?$/.test(w)) continue;
    if (UNIT_WORDS.has(w) || FILLER_WORDS.has(w)) continue;
    if (w.length > 3 && w.endsWith('s')) w = w.slice(0, -1);
    if (w) out.push(w);
  }
  return out;
}

export function isConfidentNameMatch(queryName, candidateName) {
  const q = wordTokens(queryName);
  if (!q.length) return false;
  const c = new Set(wordTokens(candidateName));
  return q.every(w => c.has(w));
}

export function tierRank(dataType) {
  const i = USDA_TYPE_ORDER.indexOf(String(dataType || ''));
  return i === -1 ? USDA_TYPE_ORDER.length : i;
}

export function pickConfidentUsdaMatch(queryName, items) {
  if (!Array.isArray(items)) return null;
  let best = null;
  let bestRank = Infinity;
  for (const item of items) {
    if (!item || !isConfidentNameMatch(queryName, item.name)) continue;
    const rank = tierRank(item.dataType);
    if (rank < bestRank) { best = item; bestRank = rank; }
  }
  return best;
}

export function findSingleExactMatch(queryName, sources) {
  const q = normalizeName(queryName);
  const hits = [];
  for (const source of ['local', 'off', 'usda']) {
    for (const item of (sources?.[source] || [])) {
      if (item && normalizeName(item.name) === q) hits.push({ source, item });
    }
  }
  return hits.length === 1 ? hits[0] : null;
}

function orderedCandidates(list, source, query) {
  const q = normalizeName(query);
  return list
    .map((candidate, i) => ({ candidate, i }))
    .sort((a, b) => {
      const ea = normalizeName(a.candidate?.name) === q ? 0 : 1;
      const eb = normalizeName(b.candidate?.name) === q ? 0 : 1;
      if (ea !== eb) return ea - eb;
      if (source === 'usda') {
        const ra = tierRank(a.candidate?.data_type);
        const rb = tierRank(b.candidate?.data_type);
        if (ra !== rb) return ra - rb;
      }
      return a.i - b.i;
    })
    .map(x => x.candidate);
}

export function mergeCandidates(sources, queryName, { limit = 5, perSource = 2 } = {}) {
  const order = ['local', 'usda', 'off'];
  const ordered = {};
  for (const source of order) {
    ordered[source] = orderedCandidates(Array.isArray(sources?.[source]) ? sources[source] : [], source, queryName);
  }
  const out = [];
  const next = { local: 0, usda: 0, off: 0 };
  for (const source of order) {
    while (next[source] < perSource && next[source] < ordered[source].length && out.length < limit) {
      out.push(ordered[source][next[source]++]);
    }
  }
  for (const source of order) {
    while (next[source] < ordered[source].length && out.length < limit) {
      out.push(ordered[source][next[source]++]);
    }
  }
  return out;
}

/**
 * A diary item's nutrition is stored per serving and Nutrition.calculate
 * multiplies it by quantity. Scale a food's per-portion nutrition before it
 * is written to a diary item at a different portion/unit. Metadata such as
 * `_derived` is copied untouched.
 */
export function scaleNutrition(nutrition, factor) {
  const f = Number(factor);
  if (!nutrition || typeof nutrition !== 'object') return nutrition;
  if (!Number.isFinite(f) || f <= 0 || f === 1) return nutrition;
  const out = {};
  for (const [key, value] of Object.entries(nutrition)) {
    if (key === '_derived') { out[key] = value; continue; }
    const n = Number(value);
    out[key] = Number.isFinite(n) ? Math.round(n * f * 10000) / 10000 : value;
  }
  return out;
}

function altGrams(item, unit) {
  const rows = parseAltUnits(item?.alt_units || item?.altUnits);
  if (!Array.isArray(rows)) return null;
  const hit = rows.find(r => String(r?.abbr || r?.unit || '').toLowerCase() === unit);
  const grams = Number(hit?.grams);
  return Number.isFinite(grams) && grams > 0 ? grams : null;
}

export function amountInUsdaUnit(item, usdaFood) {
  if (!item || !usdaFood) return null;
  const unit = String(item.unit || 'g').toLowerCase();
  const target = String(usdaFood.unit || 'g').toLowerCase();
  if (target !== 'g' && target !== 'ml') return null;
  const portion = Number(item.portion);
  if (!Number.isFinite(portion) || portion <= 0) return null;
  const qRaw = Number(item.quantity);
  const quantity = Number.isFinite(qRaw) && qRaw > 0 ? qRaw : 1;
  const total = portion * quantity;
  if (unit === target) return { amount: total, unit: target };

  const density = Number(item.density_g_ml);
  const hasDensity = Number.isFinite(density) && density > 0;
  const alt = altGrams(item, unit);
  const base = unitToGrams(unit);
  const family = unitSystem(unit);
  if (alt == null && base == null) return null;

  if (target === 'g') {
    let grams;
    if (alt != null) grams = total * alt;
    else if (family === 'ml') grams = total * base * (hasDensity ? density : 1);
    else grams = total * base;
    if (!Number.isFinite(grams) || grams <= 0) return null;
    return { amount: Math.round(grams * 100) / 100, unit: 'g' };
  }

  if (alt == null && family === 'ml') {
    const ml = total * base;
    if (!Number.isFinite(ml) || ml <= 0) return null;
    return { amount: Math.round(ml * 100) / 100, unit: 'ml' };
  }
  if (!hasDensity) return null;
  const grams = alt != null ? total * alt : total * base;
  const ml = grams / density;
  if (!Number.isFinite(ml) || ml <= 0) return null;
  return { amount: Math.round(ml * 100) / 100, unit: 'ml' };
}
