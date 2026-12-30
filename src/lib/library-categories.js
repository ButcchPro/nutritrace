/**
 * Built-in categories for the shared Foods library. They are stored as the
 * item's `category` string in the database; grouping reads that value.
 */
export const FOOD_CATEGORIES = [
  { name: 'Напитки', icon: 'local_cafe' },
  { name: 'Молочные продукты и яйца', icon: 'egg' },
  { name: 'Мясо, птица и колбасы', icon: 'restaurant' },
  { name: 'Рыба и морепродукты', icon: 'set_meal' },
  { name: 'Овощи, зелень и грибы', icon: 'eco' },
  { name: 'Фрукты и ягоды', icon: 'nutrition' },
  { name: 'Гарниры', icon: 'restaurant_menu' },
  { name: 'Крупы, макароны и хлопья', icon: 'grain' },
  { name: 'Хлеб и выпечка', icon: 'bakery_dining' },
  { name: 'Орехи и сухофрукты', icon: 'category' },
  { name: 'Масла и соусы', icon: 'opacity' },
  { name: 'Сладости и десерты', icon: 'icecream' },
  { name: 'Добавки и витамины', icon: 'medication' },
  { name: 'Другое', icon: 'category' },
];

export const MEAL_CATEGORIES = [
  { name: 'Завтраки', icon: 'breakfast_dining' },
  { name: 'Основные блюда', icon: 'dinner_dining' },
  { name: 'Супы', icon: 'soup_kitchen' },
  { name: 'Салаты', icon: 'restaurant' },
  { name: 'Гарниры', icon: 'restaurant_menu' },
  { name: 'Закуски', icon: 'tapas' },
  { name: 'Десерты', icon: 'icecream' },
  { name: 'Выпечка', icon: 'bakery_dining' },
  { name: 'Напитки', icon: 'local_cafe' },
  { name: 'Заготовки', icon: 'kitchen' },
  { name: 'Другое', icon: 'category' },
];

export const FAVORITES_GROUP = '__favorites__';
export const UNCATEGORIZED_GROUP = '__uncategorized__';

export function mergeCategories(defaults, custom = []) {
  const seen = new Set();
  const out = [];
  for (const c of defaults) {
    out.push({ name: c.name, label: '' });
    seen.add(c.name);
  }
  for (const c of (custom || [])) {
    const name = typeof c === 'string' ? c : c?.name;
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(c);
  }
  return out;
}

const ICONS = new Map([...FOOD_CATEGORIES, ...MEAL_CATEGORIES].map(c => [c.name, c.icon]));

export function categoryIcon(name) {
  return ICONS.get(name) || 'category';
}

export function categoryOrder(tab) {
  return new Map((tab === 0 ? FOOD_CATEGORIES : MEAL_CATEGORIES).map((c, i) => [c.name, i]));
}
