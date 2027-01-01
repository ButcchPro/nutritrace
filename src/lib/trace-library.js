// Trace tools that write to, or remove from, the shared Meals/Recipes/Foods
// library. Library deletions always go through the app's confirmation dialog.
import { NtApi } from './api.js';
import { confirmDialog } from '../stores/confirmDialog.js';
import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';
import { mealProposalToApi } from './trace-meal-proposal.js';

function _say(key, fallback, values) {
  try {
    const t = get(_);
    const value = t && t(key, values != null ? { values } : undefined);
    return value && value !== key ? value : fallback;
  } catch {
    return fallback;
  }
}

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

function _notifyLibraryChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('nt:library-changed'));
  }
}

function _typeLabel(itemType) {
  return _say(`ui_js.trace_library.type_${itemType}`, itemType);
}

/**
 * Delete one Foods, Meal, or Recipe row after showing the user its name and
 * asking for confirmation. Diary entries have their own delete_diary_item tool.
 */
export async function deleteLibraryItemTool({ item_type, id }) {
  const itemType = String(item_type || '').trim().toLowerCase();
  const typeLabels = { food: 'food', meal: 'meal', recipe: 'recipe' };
  if (!typeLabels[itemType]) {
    return { error: _say('ui_js.trace_library.invalid_type', 'item_type must be food, meal, or recipe.') };
  }
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    return { error: _say('ui_js.trace_library.id_required', 'id must be a positive number.') };
  }

  let item = null;
  try {
    item = itemType === 'food'
      ? await NtApi.getFood(numericId)
      : await NtApi.getMeal(numericId);
  } catch (e) {
    const error = e?.message || String(e);
    return {
      error: _say('ui_js.trace_library.read_failed',
        `Could not read the ${typeLabels[itemType]} from the library: ${error}`,
        { type: _typeLabel(itemType), error }),
    };
  }
  if (!item) {
    return {
      error: _say('ui_js.trace_library.not_found',
        `No ${typeLabels[itemType]} with id ${numericId} was found in the library. Use search_foods or get_meals to get the current id.`,
        { type: _typeLabel(itemType), id: numericId }),
    };
  }
  if (itemType !== 'food') {
    const actual = item.is_recipe ? 'recipe' : 'meal';
    if (actual !== itemType) {
      return {
        error: _say('ui_js.trace_library.wrong_type',
          `Item ${numericId} is a ${actual}, not a ${itemType}.`,
          { id: numericId, actual: _typeLabel(actual), expected: _typeLabel(itemType) }),
      };
    }
  }

  const label = _typeLabel(itemType);
  let details = '';
  if (itemType === 'food') {
    const kcal = Math.round(Number(item.nutrition?.calories) || 0);
    if (kcal > 0) {
      details = _say('ui_js.trace_library.delete_details_food', `\n- ${kcal} kcal`, { calories: kcal });
    }
  } else {
    const count = Array.isArray(item.items) ? item.items.length : 0;
    details = _say('ui_js.trace_library.delete_details_items', `\n- ${count} ingredients`, { items: count });
  }
  const message = _say('ui_js.trace_library.delete_message',
    `Delete ${typeLabels[itemType]} "${item.name}" from the library?${details}`,
    { type: label, name: item.name, details });
  const ok = await confirmDialog(_localizedDialogOptions({
    title: _say('ui_js.trace_library.delete_title', `Delete ${typeLabels[itemType]} from library?`, { type: label }),
    message,
    confirmText: 'Delete',
    cancelText: 'Cancel',
    dangerous: true,
  }));
  if (!ok) return { cancelled: true, item_type: itemType, id: numericId };

  try {
    if (itemType === 'food') await NtApi.deleteFood(numericId);
    else await NtApi.deleteMeal(numericId);
    _notifyLibraryChanged();
    return { ok: true, deleted: { id: numericId, item_type: itemType, name: item.name } };
  } catch (e) {
    const error = e?.message || String(e);
    return {
      error: _say('ui_js.trace_library.delete_failed',
        `Failed to delete the ${typeLabels[itemType]}: ${error}`,
        { type: label, error }),
    };
  }
}

/** Save a reviewed proposal into Meals or Recipes via the existing API. */
export async function saveMealProposal(proposal) {
  const saved = await NtApi.createMeal(mealProposalToApi(proposal));
  if (!saved?.id) throw new Error('The library did not return the new item.');
  _notifyLibraryChanged();
  return saved;
}
