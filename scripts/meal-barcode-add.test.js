import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const diary = read('src/routes/Diary.svelte');
const foods = read('src/routes/Foods.svelte');
const en = JSON.parse(read('src/i18n/en.json'));
const ru = JSON.parse(read('src/i18n/ru.json'));

const menuStart = diary.indexOf('bind:open={showMealAction}');
const menuEnd = diary.indexOf('<!-- Meal target picker', menuStart);
const menu = diary.slice(menuStart, menuEnd);

test('meal overflow menu offers barcode scan for populated and empty meals', () => {
  assert.ok(menuStart > 0 && menuEnd > menuStart, 'meal action sheet block is present');
  assert.equal((menu.match(/value: 'scan'/g) || []).length, 2);
  assert.equal((menu.match(/icon: 'barcode_scanner'/g) || []).length, 2);
  assert.equal((menu.match(/value: 'add'/g) || []).length, 2);
  assert.equal((menu.match(/icon: 'restaurant'/g) || []).length, 2);
  assert.match(menu, /ui_diary\.actions\.add_from_foods/);
  assert.match(menu, /ui_diary\.actions\.add_by_barcode/);
  assert.match(menu, /value: 'move'[\s\S]*?value: 'copy_to'[\s\S]*?value: 'clear'/);
  assert.match(diary, /else if \(e\.detail\?\.value === 'scan'\) openScanFood\(actionMealIdx\);/);
  assert.match(diary, /function openScanFood\(mealIdx\) \{ openFoodsPicker\(mealIdx, true\); \}/);
  assert.match(diary, /push\('\/foods\?pick=1&meal=' \+ mealIdx \+ '&date=' \+ \$currentDate \+ \(scan \? '&scan=1' : ''\)\);/);
});

test('Foods opens the scanner from scan=1 in pick mode', () => {
  assert.match(foods, /let scannerOpen = false;\s*let _autoScanHandled = false;/);
  assert.match(foods, /\$: if \(!_autoScanHandled && pickMode && params\.scan === '1'\) \{\s*_autoScanHandled = true;\s*scannerOpen = true;/);
  assert.match(foods, /on:scan=\{handleScan\}/);
  assert.equal(en.ui_diary.actions.add_by_barcode, 'Add by Barcode');
  assert.equal(ru.ui_diary.actions.add_by_barcode, 'Добавить по штрихкоду');
  assert.equal(en.ui_diary.actions.add_from_foods, 'Add from Foods');
  assert.equal(ru.ui_diary.actions.add_from_foods, 'Добавить из Еды');
});
