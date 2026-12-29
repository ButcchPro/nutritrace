import { normalizeBarcode } from './barcode.js';

/**
 * Look up a scanned barcode in the free sources, in priority order:
 * Open Food Facts, then USDA FoodData Central Branded Foods (when enabled).
 * The function only reads; saving/logging stays with the caller.
 */
export async function lookupBarcodeFood(code, {
  api,
  usda,
  offEnabled = true,
  usdaEnabled = false,
  usdaApiKey = '',
} = {}) {
  const normalized = normalizeBarcode(code);
  if (!normalized) return { food: null, source: null };

  if (offEnabled && api?.lookupBarcode) {
    try {
      const food = await api.lookupBarcode(normalized);
      if (food) return { food: { ...food, _barcodeSource: 'off' }, source: 'off' };
    } catch { /* try the next enabled source */ }
  }

  if (usdaEnabled && usdaApiKey && usda?.lookupBarcode) {
    try {
      const food = await usda.lookupBarcode(normalized, usdaApiKey);
      if (food) {
        return {
          food: { ...food, barcode: normalized, _barcodeSource: 'usda' },
          source: 'usda',
        };
      }
    } catch { /* no match */ }
  }

  return { food: null, source: null };
}
