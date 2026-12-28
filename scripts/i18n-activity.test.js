import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const compendium = JSON.parse(read('src/lib/activity-compendium.json'));
const en = JSON.parse(read('src/i18n/en.json')).ui_activity_catalog;
const ru = JSON.parse(read('src/i18n/ru.json')).ui_activity_catalog;

const activityKey = id => id.replace(/[^a-zA-Z0-9_-]/g, '_');
const categoryKey = category => category.toLowerCase().replace(/[^a-z0-9_-]/g, '_');

test('every built-in activity has English and Russian display names', () => {
  assert.ok(Array.isArray(compendium.activities));
  assert.ok(compendium.activities.length > 100);
  for (const activity of compendium.activities) {
    const key = activityKey(activity.id);
    assert.equal(en.activities[key], activity.name, `English label drifted for ${activity.id}`);
    assert.equal(typeof ru.activities[key], 'string', `Russian label missing for ${activity.id}`);
    assert.ok(ru.activities[key].trim().length > 0, `empty Russian label for ${activity.id}`);
  }
});

test('every built-in activity category has English and Russian labels', () => {
  const categories = [...new Set(compendium.activities.map(a => a.category))];
  assert.ok(categories.length > 0);
  for (const category of categories) {
    const key = categoryKey(category);
    assert.equal(en.categories[key], category, `English category label drifted for ${category}`);
    assert.equal(typeof ru.categories[key], 'string', `Russian category label missing for ${category}`);
    assert.ok(ru.categories[key].trim().length > 0, `empty Russian category label for ${category}`);
  }
});
