import { writable, get } from 'svelte/store';
import { _ } from 'svelte-i18n';

/** Look up translated copy at call time; the English source is the fallback. */
function _say(key, fallback) {
  try {
    const value = get(_)(key);
    return value && value !== key ? value : fallback;
  } catch {
    return fallback;
  }
}

/** Global confirm-dialog store.
 *
 *  Usage from any component:
 *    import { confirmDialog } from '../../stores/confirmDialog.js';
 *    if (!await confirmDialog({ title: 'Delete?', message: '...', dangerous: true })) return;
 *
 *  A single <ConfirmDialogMount /> instance (mounted in App.svelte) renders
 *  the Dialog and resolves the awaiting promise on user action.
 */

export const confirmRequest = writable(null);

export function confirmDialog({
  title = _say('ui_js2.confirm.title', 'Are you sure?'),
  message = '',
  confirmText = _say('ui_leftovers.dialog.ok', 'OK'),
  cancelText = _say('common.cancel', 'Cancel'),
  dangerous = false,
} = {}) {
  return new Promise(resolve => {
    confirmRequest.set({ title, message, confirmText, cancelText, dangerous, resolve });
  });
}
