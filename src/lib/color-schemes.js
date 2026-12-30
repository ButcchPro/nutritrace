/**
 * Named color schemes for the Bento interface. The active scheme is stored as
 * `colorScheme`; scheme tokens themselves live in src/styles/tokens.css under
 * `[data-scheme="<id>"]` plus the matching light/dark theme.
 */
export const COLOR_SCHEMES = [
  {
    id: 'northern-pastel',
    nameKey: 'ui_settings_general.appearance.schemes.northern_pastel_name',
    swatches: ['#435B70', '#487368', '#8F755A', '#344A3F'],
  },
  {
    id: 'rose-quartz',
    nameKey: 'ui_settings_general.appearance.schemes.rose_quartz_name',
    swatches: ['#8E4A67', '#B76A7A', '#B05A4B', '#7E3F52'],
  },
  {
    id: 'graphite',
    nameKey: 'ui_settings_general.appearance.schemes.graphite_name',
    swatches: ['#39434E', '#53606D', '#6F7C89', '#3F4750'],
  },
];

export const DEFAULT_COLOR_SCHEME = COLOR_SCHEMES[0].id;

export function normalizeColorScheme(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return COLOR_SCHEMES.some(scheme => scheme.id === id) ? id : DEFAULT_COLOR_SCHEME;
}
