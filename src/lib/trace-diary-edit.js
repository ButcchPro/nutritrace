// Trace tools for deleting and editing one existing diary entry.
// Every write is preceded by the app's confirmation dialog; nothing is
// written when the user cancels.
import { NtApi } from './api.js';
import { confirmDialog } from '../stores/confirmDialog.js';
import { buildDiaryWritePayload, currentDate, loadEntry } from '../stores/diary.js';
import { mealNames } from '../stores/settings.js';
import { scaleFactor } from './units.js';
import { scaleNutrition } from './usda-match.js';

function viewDate() {
  let value = null;
  currentDate.subscribe(v => value = v)();
  return value;
}

function mealList() {
  return mealNames.get() || ['Breakfast', 'Lunch', 'Dinner', 'Snacks'];
}

function mealLabel(index) {
  const names = mealList();
  return names[index] || `Meal ${index + 1}`;
}

function kcalOf(item) {
  return Math.round((Number(item.nutrition?.calories) || 0) * (Number(item.quantity) || 1));
}

function amountLabel(item) {
  if (item.type === 'quick_calories') return 'quick calories';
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
  if (!id) return { error: 'uuid is required. Read it from get_diary for that date.' };
  let entry;
  try { entry = await readEntry(date); } catch (e) {
    return { error: 'Could not read the diary for ' + date + ': ' + (e?.message || String(e)) };
  }
  const item = findItem(entry, id);
  if (!item) return { error: `No diary item with uuid ${id} on ${date}. Read get_diary again for the current ids.` };

  const meal = mealLabel(Number(item.meal ?? 0));
  const message = `Delete from ${meal} on ${date}?\n- ${item.name} (${amountLabel(item)}, ${kcalOf(item)} kcal)`;
  const ok = await confirmDialog({
    title: 'Delete diary item?',
    message,
    confirmText: 'Delete',
    cancelText: 'Cancel',
    dangerous: true,
  });
  if (!ok) return { cancelled: true, date, uuid: id };

  // Re-read after the dialog so edits made to other items while it was open survive.
  try { entry = await readEntry(date); } catch (e) {
    return { error: 'Could not re-read the diary: ' + (e?.message || String(e)) };
  }
  const fresh = findItem(entry, id);
  if (!fresh) return { error: 'That diary item was already removed; nothing was deleted.' };
  try {
    const nextItems = (entry.items || []).filter(it => it.uuid !== id);
    await NtApi.saveDiaryDate(date, payloadFor(entry, date, nextItems, [id]));
    await refreshIfVisible(date);
    return {
      ok: true, date, uuid: id,
      deleted: { name: fresh.name, meal, amount: amountLabel(fresh), calories: kcalOf(fresh) },
    };
  } catch (e) {
    return { error: 'Failed to delete the diary item: ' + (e?.message || String(e)) };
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
    if (!next) return { error: 'name cannot be empty.' };
    if (next !== item.name) {
      updated.name = next;
      changes.push(`name: ${item.name} → ${next}`);
    }
  }

  if (fields.meal !== undefined) {
    const raw = Number(fields.meal);
    if (!Number.isFinite(raw)) return { error: 'meal must be a numeric index.' };
    const names = mealList();
    const idx = Math.round(raw);
    if (idx < 0 || idx >= names.length) return { error: `meal index must be between 0 and ${names.length - 1}.` };
    const oldIdx = Number(item.meal ?? 0);
    if (oldIdx !== idx) {
      updated.meal = idx;
      changes.push(`meal: ${names[oldIdx] || ('Meal ' + (oldIdx + 1))} → ${names[idx] || ('Meal ' + (idx + 1))}`);
    }
  }

  if (fields.notes !== undefined) {
    const next = String(fields.notes ?? '').trim();
    const old = String(item.notes || '').trim();
    if (next !== old) {
      if (next) updated.notes = next;
      else delete updated.notes;
      changes.push(next ? `notes: ${JSON.stringify(next)}` : 'notes: cleared');
    }
  }

  if (isQuick) {
    if (fields.portion !== undefined || fields.unit !== undefined) {
      return { error: 'This is a Quick Calories entry: it has no portion or unit. Use calories to change its kcal.' };
    }
    if (fields.calories !== undefined) {
      const c = Number(fields.calories);
      if (!Number.isFinite(c) || c <= 0) return { error: 'calories must be a positive number.' };
      const old = Number(item.nutrition?.calories) || 0;
      updated.nutrition = { ...(updated.nutrition || {}), calories: c };
      if (c !== old) changes.push(`calories: ${old} → ${c}`);
    }
  } else {
    if (fields.calories !== undefined && fields.calories !== null) {
      return { error: 'Only a Quick Calories entry can set calories directly. For a food, change portion/quantity or replace it with log_food / replace_meal_with_usda.' };
    }
    const oldP = Number(item.portion) > 0 ? Number(item.portion) : 100;
    const oldU = item.unit || 'g';
    const nextP = fields.portion !== undefined ? Number(fields.portion) : oldP;
    const nextU = fields.unit !== undefined ? String(fields.unit ?? '').trim() : oldU;
    if (!Number.isFinite(nextP) || nextP <= 0) return { error: 'portion must be a positive number.' };
    if (!nextU) return { error: 'unit cannot be empty.' };
    if (nextP !== oldP || nextU !== oldU) {
      const factor = scaleFactor(oldP, oldU, nextP, nextU, item);
      updated.nutrition = scaleNutrition(updated.nutrition, factor);
      updated.portion = nextP;
      updated.unit = nextU;
      changes.push(`amount: ${oldP} ${oldU} → ${nextP} ${nextU}`);
    }
  }

  if (fields.quantity !== undefined) {
    const q = Number(fields.quantity);
    if (!Number.isFinite(q) || q <= 0) return { error: 'quantity must be a positive number.' };
    const oldQ = Number(item.quantity) || 1;
    if (q !== oldQ) {
      updated.quantity = q;
      changes.push(`quantity: ${oldQ} → ${q}`);
    }
  }

  if (!changes.length) return { error: 'No actual changes. Pass at least one field with a new value.' };
  updated.updatedAt = new Date().toISOString();
  return { updated, changes };
}

export async function editDiaryItemTool({ uuid, date, ...fields }) {
  const id = String(uuid || '').trim();
  if (!id) return { error: 'uuid is required. Read it from get_diary for that date.' };
  let entry;
  try { entry = await readEntry(date); } catch (e) {
    return { error: 'Could not read the diary for ' + date + ': ' + (e?.message || String(e)) };
  }
  const item = findItem(entry, id);
  if (!item) return { error: `No diary item with uuid ${id} on ${date}. Read get_diary again for the current ids.` };

  const preview = applyDiaryEdits(item, fields);
  if (preview.error) return { error: preview.error };
  const meal = mealLabel(Number(item.meal ?? 0));
  const message = `Edit ${item.name} in ${meal} on ${date}?\n`
    + preview.changes.map(c => `- ${c}`).join('\n')
    + `\nResult: ${preview.updated.name} (${mealLabel(Number(preview.updated.meal ?? 0))}), ${amountLabel(preview.updated)}, ${kcalOf(preview.updated)} kcal.`;
  const ok = await confirmDialog({
    title: 'Edit diary item?',
    message,
    confirmText: 'Save',
    cancelText: 'Cancel',
    dangerous: false,
  });
  if (!ok) return { cancelled: true, date, uuid: id };

  // Re-read after the dialog so the edit is applied to the latest snapshot.
  try { entry = await readEntry(date); } catch (e) {
    return { error: 'Could not re-read the diary: ' + (e?.message || String(e)) };
  }
  const fresh = findItem(entry, id);
  if (!fresh) return { error: 'That diary item was already removed; nothing was edited.' };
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
    return { error: 'Failed to edit the diary item: ' + (e?.message || String(e)) };
  }
}
