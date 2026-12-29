/**
 * Barcode normalization shared by the scanner, USDA matching and local lookup.
 * A UPC-A code is commonly stored by Open Food Facts as the same EAN-13 with
 * a leading zero, so 12-digit input is widened once and then compared on a
 * 14-digit GTIN basis. Non-numeric scanned payloads stay untouched.
 */

const DIGITS = /^\d+$/;

export function normalizeBarcode(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const compact = raw.replace(/[\s-]+/g, '');
  if (!DIGITS.test(compact)) return raw;
  return compact.length === 12 ? '0' + compact : compact;
}

export function canonicalGtin(value) {
  const code = normalizeBarcode(value);
  if (!DIGITS.test(code) || code.length < 8 || code.length > 14) return code;
  return code.padStart(14, '0');
}

export function sameBarcode(a, b) {
  const x = normalizeBarcode(a);
  const y = normalizeBarcode(b);
  if (!x || !y) return false;
  if (DIGITS.test(x) && DIGITS.test(y)) return canonicalGtin(x) === canonicalGtin(y);
  return x === y;
}
