import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  unitAllowedInMeasurementSystem,
  filterUnitGroupsByMeasurementSystem,
} from '../src/lib/units.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

const groups = [
  { label: 'metric mass', units: [{ abbr: 'g' }, { abbr: 'mg' }, { abbr: 'kg' }] },
  { label: 'US mass', units: [{ abbr: 'oz' }, { abbr: 'lb' }] },
  { label: 'metric volume', units: [{ abbr: 'ml' }, { abbr: 'l' }] },
  { label: 'US volume', units: [{ abbr: 'tsp' }, { abbr: 'tbsp' }, { abbr: 'fl oz' }, { abbr: 'cup' }] },
  { label: 'count', units: [{ abbr: 'piece' }, { abbr: 'slice' }, { abbr: 'serving' }] },
  { label: 'custom', units: [{ abbr: 'ломтик' }] },
];

function flatten(list) {
  return list.flatMap(group => group.units.map(unit => unit.abbr));
}

test('measurement system filters mass and volume units to metric or imperial', () => {
  assert.deepEqual(
    flatten(filterUnitGroupsByMeasurementSystem(groups, 'metric')),
    ['g', 'mg', 'kg', 'ml', 'l', 'piece', 'slice', 'serving', 'ломтик'],
  );
  assert.deepEqual(
    flatten(filterUnitGroupsByMeasurementSystem(groups, 'imperial')),
    ['oz', 'lb', 'tsp', 'tbsp', 'fl oz', 'cup', 'piece', 'slice', 'serving', 'ломтик'],
  );
  assert.equal(unitAllowedInMeasurementSystem('g', 'imperial'), false);
  assert.equal(unitAllowedInMeasurementSystem('lb', 'metric'), false);
  assert.equal(unitAllowedInMeasurementSystem('piece', 'metric'), true);
  assert.equal(unitAllowedInMeasurementSystem('piece', 'imperial'), true);
  assert.equal(unitAllowedInMeasurementSystem('ломтик', 'metric'), true);
  assert.equal(unitAllowedInMeasurementSystem('anything', 'all'), true);
});

test('the currently selected unit stays visible across a system change', () => {
  assert.ok(flatten(filterUnitGroupsByMeasurementSystem(groups, 'metric', 'cup')).includes('cup'));
  assert.ok(flatten(filterUnitGroupsByMeasurementSystem(groups, 'imperial', 'g')).includes('g'));
  const unchanged = filterUnitGroupsByMeasurementSystem(groups, 'all');
  assert.equal(unchanged, groups);
});

test('the setting lives in Regional units and is persisted in USER_PREFS', () => {
  const store = read('src/stores/settings.js');
  assert.match(store, /'measurementSystem'/);
  assert.match(store, /createSettingStore\('measurementSystem', 'metric'\)/);
  const page = read('src/routes/settings/Regional.svelte');
  assert.match(page, /measurementSystem/);
  assert.match(page, /settings\.regional\.measurement_system/);
  assert.match(page, /value="metric"/);
  assert.match(page, /value="imperial"/);
  for (const lang of ['en', 'ru']) {
    const dict = JSON.parse(read(`src/i18n/${lang}.json`));
    for (const key of ['measurement_system', 'measurement_system_desc', 'system_metric', 'system_imperial']) {
      assert.equal(typeof dict.settings.regional[key], 'string', `${lang} settings.regional.${key}`);
    }
  }
});

test('UnitPicker applies the preference to the catalog and keeps food-specific extra units', () => {
  const picker = read('src/components/ui/UnitPicker.svelte');
  assert.match(picker, /import \{[^}]*measurementSystem[^}]*\} from '\.\.\/\.\.\/stores\/settings\.js'/);
  assert.match(picker, /filterUnitGroupsByMeasurementSystem\(permitted, \$measurementSystem, value\)/);
  assert.doesNotMatch(picker, /\.filter\(u => String\(u\.abbr\)\.toLowerCase\(\) === current[\s\S]{0,80}\$measurementSystem/);
});
