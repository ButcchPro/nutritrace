/**
 * Validation and response filtering for the free UPCitemdb metadata lookup.
 * This source can only fill identity fields (name/brand), never nutrition.
 */

const BARCODE = /^\d{8,14}$/;

export function normalizeMetaCode(value) {
  let raw = String(value ?? '').trim().replace(/[\s-]+/g, '');
  if (/^\d{12}$/.test(raw)) raw = '0' + raw;
  return BARCODE.test(raw) ? raw : null;
}

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function metadataFromUpcItemDb(data) {
  const item = Array.isArray(data?.items) ? data.items[0] : null;
  if (!item) return null;
  const title = cleanText(item.title, 160);
  const brand = cleanText(item.brand, 80);
  if (!title && !brand) return null;
  return { title, brand };
}
