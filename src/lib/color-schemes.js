/**
 * Named color schemes for the Bento interface. The active scheme is stored as
 * `colorScheme`; scheme tokens themselves live in src/styles/tokens.css under
 * `[data-scheme="<id>"]` plus the matching light/dark theme.
 */
export const COLOR_SCHEMES = [
  {
    id: 'northern-pastel',
    nameKey: 'ui_settings_general.appearance.schemes.northern_pastel_name',
    descKey: 'ui_settings_general.appearance.schemes.northern_pastel_desc',
    swatches: ['#435B70', '#487368', '#8F755A', '#344A3F'],
    previewBg: '#F5F6F4',
    previewCard: '#FFFFFF',
    previewText: '#2C3531',
  },
];

export const DEFAULT_COLOR_SCHEME = COLOR_SCHEMES[0].id;

export function normalizeColorScheme(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return COLOR_SCHEMES.some(scheme => scheme.id === id) ? id : DEFAULT_COLOR_SCHEME;
}
