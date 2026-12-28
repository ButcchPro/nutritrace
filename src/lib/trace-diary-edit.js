// Trace tools for deleting and editing one existing diary entry.
// Every write is preceded by the app's confirmation dialog; nothing is
// written when the user cancels.
import { NtApi } from './api.js';
import { confirmDialog } from '../stores/confirmDialog.js';
import { buildDiaryWritePayload, currentDate, loadEntry } from '../stores/diary.js';
import { mealNames } from '../stores/settings.js';
import { scaleFactor } from './units.js';
import { scaleNutrition } from './usda-match.js';
import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';

// Confirm dialogs and the edit preview are built synchronously, so read the
// current locale at call time. Fall back to the English source when the
// dictionary is unavailable.
function _say(key, fallback, values) {
  try {
    const t = get(_);
    const value = t && t(key, values != null ? { values } : undefined);
    return value && value !== key ? value : fallback;
  } catch {
    return fallback;
  }
}

// Standard dialog buttons are authored at the call sites with their
// canonical English labels; translate them at call time so they follow the
// active locale while those literals remain the English fallbacks.
const _DIALOG_LABEL_KEYS = {
  Delete: 'common.delete',
  Save: 'common.save',
  Cancel: 'common.cancel',
};

function _localizedDialogOptions(options) {
  const translate = text => (text && _DIALOG_LABEL_KEYS[text] ? _say(_DIALOG_LABEL_KEYS[text], text) : text);
  return {
    ...options,
    confirmText: translate(options.confirmText),
    cancelText: translate(options.cancelText),
  };
}

function viewDate() {
  let value = null;
  currentDate.subscribe(v => value = v)();
  return value;
}

function mealList() {
  return mealNames.get() || ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
}

function fallbackMeal(index) {
  return _say('ui_js.trace_diary.meal_fallback', `Meal ${index + 1}`, { index: index + 1 });
}

function mealLabel(index) {
  const names = mealList();
  return names[index] || fallbackMeal(index);
}

function kcalOf(item) {
  return Math.round((Number(item.nutrition?.calories) || 0) * (Number(item.quantity) || 1));
}

function amountLabel(item) {
  if (item.type === 'quick_calories') return _say('ui_js.trace_diary.quick_calories_label', 'quick calories');
  const portion = item.portion ?? 100;
  const unit = item.unit || 'g';
  const quantity = Number(item.quantity) || 1;
  return `${portion} ${unit}${quantity !== 1 ? ' × ' + quantity : ''}`;
}

function payloadFor(entry, date, items, deletedUuids) {
  return buildDiaryWritePayload({
    items,
    body_stats: entry.body_stats || entry.bodyStats || {},
    water: Array.isArray(entry.water) ? entry.water : [],
    notes: typeof entry.notes === 'string' ? entry.notes : '',
    deleted_uuids: { items: deletedUuids, water: [] },
  });
}

async function refreshIfVisible(date) {
  if (viewDate() === date) await loadEntry(date);
}

function readEntry(date) {
  return NtApi.getDiaryDate(date);
}

function findItem(entry, uuid) {
  return (Array.isArray(entry?.items) ? entry.items : []).find(it => it.uuid === uuid) || null;
}

export async function deleteDiaryItemTool({ uuid, date }) {
  const id = String(uuid || '').trim();
  if (!id) return { error: _say('ui_js.trace_diary.uuid_required', 'uuid is required. Read it from get_diary for that date.') };
  let entry;
  try { entry = await readEntry(date); } catch (e) {
    const error = e?.message || String(e);
    return { error: _say('ui_js.trace_diary.read_failed', 'Could not read the diary for ' + date + ': ' + error, { date, error }) };
  }
  const item = findItem(entry, id);
  if (!item) return { error: _say('ui_js.trace_diary.item_not_found', `No diary item with uuid ${id} on ${date}. Read get_diary again for the current ids.`, { uuid: id, date }) };

  const meal = mealLabel(Number(item.meal ?? 0));
  const amount = amountLabel(item);
  const calories = kcalOf(item);
  const message = _say('ui_js.trace_diary.delete_message',
    `Delete from ${meal} on ${date}?\n- ${item.name} (${amount}, ${calories} kcal)`,
    { meal, date, name: item.name, amount, calories });
  const ok = await confirmDialog(_localizedDialogOptions({
    title: _say('ui_js.trace_diary.delete_title', 'Delete diary item?'),
    message,
    confirmText: 'Delete',
    cancelText: 'Cancel',
    dangerous: true,
  }));
  if (!ok) return { cancelled: true, date, uuid: id };

  // Re-read after the dialog so edits made to other items while it was open survive.
  try { entry = await readEntry(date); } catch (e) {
    const error = e?.message || String(e);
    return { error: _say('ui_js.trace_diary.reread_failed', 'Could not re-read the diary: ' + error, { error }) };
  }
  const fresh = findItem(entry, id);
  if (!fresh) return { error: _say('ui_js.trace_diary.already_removed_delete', 'That diary item was already removed; nothing was deleted.') };
  try {
    const nextItems = (entry.items || []).filter(it => it.uuid !== id);
    await NtApi.saveDiaryDate(date, payloadFor(entry, date, nextItems, [id]));
    await refreshIfVisible(date);
    return {
      ok: true, date, uuid: id,
      deleted: { name: fresh.name, meal, amount: amountLabel(fresh), calories: kcalOf(fresh) },
    };
  } catch (e) {
    const error = e?.message || String(e);
    return { error: _say('ui_js.trace_diary.delete_failed', 'Failed to delete the diary item: ' + error, { error }) };
  }
}

/**
 * Apply the requested changes to one item snapshot. Pure apart from the store
 * read of the meal names. Returns { updated, changes } or { error }.
 */
export function applyDiaryEdits(item, fields = {}) {
  const updated = {
    ...item,
    nutrition: item.nutrition && typeof item.nutrition === 'object' ? { ...item.nutrition } : item.nutrition,
  };
  const changes = [];
  const isQuick = item.type === 'quick_calories';

  if (fields.name !== undefined) {
    const next = String(fields.name ?? '').trim();
    if (!next) return { error: _say('ui_js.trace_diary.name_empty', 'name cannot be empty.') };
    if (next !== item.name) {
      updated.name = next;
      changes.push(_say('ui_js.trace_diary.change_name', `name: ${item.name} → ${next}`, { from: item.name, to: next }));
    }
  }

  if (fields.meal !== undefined) {
    const raw = Number(fields.meal);
    if (!Number.isFinite(raw)) return { error: _say('ui_js.trace_diary.meal_numeric', 'meal must be a numeric index.') };
    const names = mealList();
    const idx = Math.round(raw);
    if (idx < 0 || idx >= names.length) return { error: _say('ui_js.trace_diary.meal_index_range', `meal index must be between 0 and ${names.length - 1}.`, { max: names.length - 1 }) };
    const oldIdx = Number(item.meal ?? 0);
    if (oldIdx !== idx) {
      updated.meal = idx;
      const fromMeal = names[oldIdx] || fallbackMeal(oldIdx);
      const toMeal = names[idx] || fallbackMeal(idx);
      changes.push(_say('ui_js.trace_diary.change_meal', `meal: ${fromMeal} → ${toMeal}`, { from: fromMeal, to: toMeal }));
    }
  }

  if (fields.notes !== undefined) {
    const next = String(fields.notes ?? '').trim();
    const old = String(item.notes || '').trim();
    if (next !== old) {
      if (next) updated.notes = next;
      else delete updated.notes;
      changes.push(next
        ? _say('ui_js.trace_diary.notes_value', `notes: ${JSON.stringify(next)}`, { value: JSON.stringify(next) })
        : _say('ui_js.trace_diary.notes_cleared', 'notes: cleared'));
    }
  }

  if (isQuick) {
    if (fields.portion !== undefined || fields.unit !== undefined) {
      return { error: _say('ui_js.trace_diary.quick_entry_no_portion', 'This is a Quick Calories entry: it has no portion or unit. Use calories to change its kcal.') };
    }
    if (fields.calories !== undefined) {
      const c = Number(fields.calories);
      if (!Number.isFinite(c) || c <= 0) return { error: _say('ui_js.trace_diary.calories_positive', 'calories must be a positive number.') };
      const old = Number(item.nutrition?.calories) || 0;
      updated.nutrition = { ...(updated.nutrition || {}), calories: c };
      if (c !== old) changes.push(_say('ui_js.trace_diary.change_calories', `calories: ${old} → ${c}`, { from: old, to: c }));
    }
  } else {
    if (fields.calories !== undefined && fields.calories !== null) {
      return { error: _say('ui_js.trace_diary.only_quick_can_set_calories', 'Only a Quick Calories entry can set calories directly. For a food, change portion/quantity or replace it with log_food / replace_meal_with_usda.') };
    }
    const oldP = Number(item.portion) > 0 ? Number(item.portion) : 100;
    const oldU = item.unit || 'g';
    const nextP = fields.portion !== undefined ? Number(fields.portion) : oldP;
    const nextU = fields.unit !== undefined ? String(fields.unit ?? '').trim() : oldU;
    if (!Number.isFinite(nextP) || nextP <= 0) return { error: _say('ui_js.trace_diary.portion_positive', 'portion must be a positive number.') };
    if (!nextU) return { error: _say('ui_js.trace_diary.unit_empty', 'unit cannot be empty.') };
    if (nextP !== oldP || nextU !== oldU) {
      const factor = scaleFactor(oldP, oldU, nextP, nextU, item);
      updated.nutrition = scaleNutrition(updated.nutrition, factor);
      updated.portion = nextP;
      updated.unit = nextU;
      const from = `${oldP} ${oldU}`;
      const to = `${nextP} ${nextU}`;
      changes.push(_say('ui_js.trace_diary.change_amount', `amount: ${from} → ${to}`, { from, to }));
    }
  }

  if (fields.quantity !== undefined) {
    const q = Number(fields.quantity);
    if (!Number.isFinite(q) || q <= 0) return { error: _say('ui_js.trace_diary.quantity_positive', 'quantity must be a positive number.') };
    const oldQ = Number(item.quantity) || 1;
    if (q !== oldQ) {
      updated.quantity = q;
      changes.push(_say('ui_js.trace_diary.change_quantity', `quantity: ${oldQ} → ${q}`, { from: oldQ, to: q }));
    }
  }

  if (!changes.length) return { error: _say('ui_js.trace_diary.no_changes', 'No actual changes. Pass at least one field with a new value.') };
  updated.updatedAt = new Date().toISOString();
  return { updated, changes };
}

export async function editDiaryItemTool({ uuid, date, ...fields }) {
  const id = String(uuid || '').trim();
  if (!id) return { error: _say('ui_js.trace_diary.uuid_required', 'uuid is required. Read it from get_diary for that date.') };
  let entry;
  try { entry = await readEntry(date); } catch (e) {
    const error = e?.message || String(e);
    return { error: _say('ui_js.trace_diary.read_failed', 'Could not read the diary for ' + date + ': ' + error, { date, error }) };
  }
  const item = findItem(entry, id);
  if (!item) return { error: _say('ui_js.trace_diary.item_not_found', `No diary item with uuid ${id} on ${date}. Read get_diary again for the current ids.`, { uuid: id, date }) };

  const preview = applyDiaryEdits(item, fields);
  if (preview.error) return { error: preview.error };
  const meal = mealLabel(Number(item.meal ?? 0));
  const changes = preview.changes.map(c => `- ${c}`).join('\n');
  const resultName = preview.updated.name;
  const resultMeal = mealLabel(Number(preview.updated.meal ?? 0));
  const resultAmount = amountLabel(preview.updated);
  const resultCalories = kcalOf(preview.updated);
  const message = _say('ui_js.trace_diary.edit_message',
    `Edit ${item.name} in ${meal} on ${date}?\n${changes}\nResult: ${resultName} (${resultMeal}), ${resultAmount}, ${resultCalories} kcal.`,
    { name: item.name, meal, date, changes, resultName, resultMeal, resultAmount, resultCalories });
  const ok = await confirmDialog(_localizedDialogOptions({
    title: _say('ui_js.trace_diary.edit_title', 'Edit diary item?'),
    message,
    confirmText: 'Save',
    cancelText: 'Cancel',
    dangerous: false,
  }));
  if (!ok) return { cancelled: true, date, uuid: id };

  // Re-read after the dialog so the edit is applied to the latest snapshot.
  try { entry = await readEntry(date); } catch (e) {
    const error = e?.message || String(e);
    return { error: _say('ui_js.trace_diary.reread_failed', 'Could not re-read the diary: ' + error, { error }) };
  }
  const fresh = findItem(entry, id);
  if (!fresh) return { error: _say('ui_js.trace_diary.already_removed_edit', 'That diary item was already removed; nothing was edited.') };
  const result = applyDiaryEdits(fresh, fields);
  if (result.error) return { error: result.error };
  try {
    const nextItems = (entry.items || []).map(it => it.uuid === id ? result.updated : it);
    await NtApi.saveDiaryDate(date, payloadFor(entry, date, nextItems, []));
    await refreshIfVisible(date);
    return {
      ok: true, date, uuid: id, changes: result.changes,
      item: {
        name: result.updated.name,
        meal: Number(result.updated.meal ?? 0),
        meal_name: mealLabel(Number(result.updated.meal ?? 0)),
        portion: result.updated.portion,
        unit: result.updated.unit,
        quantity: Number(result.updated.quantity) || 1,
        calories: kcalOf(result.updated),
      },
    };
  } catch (e) {
    const error = e?.message || String(e);
    return { error: _say('ui_js.trace_diary.edit_failed', 'Failed to edit the diary item: ' + error, { error }) };
  }
}
