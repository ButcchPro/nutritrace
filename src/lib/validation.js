/**
 * Password rules — single source of truth. Mirrors the server's validator
 * in server/routes/auth.js. Any change here should be reflected there too.
 *
 * Required:
 *   - 8+ characters
 *   - at least one lowercase
 *   - at least one uppercase
 *   - at least one digit
 *   - at least one special character
 */
import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';

// Password checks and strength labels are synchronous, so read the current
// translation at call time through svelte-i18n's store. Fall back to the
// English source text when the dictionary is not loaded yet.
function _say(key, fallback) {
  try {
    const t = get(_);
    const value = t && t(key);
    return value && value !== key ? value : fallback;
  } catch {
    return fallback;
  }
}

export function validatePassword(pw) {
  if (!pw || pw.length < 8) return _say('ui_js.validation.password_min_length', 'Password must be at least 8 characters');
  if (!/[a-z]/.test(pw)) return _say('ui_js.validation.password_lowercase', 'Password must include a lowercase letter');
  if (!/[A-Z]/.test(pw)) return _say('ui_js.validation.password_uppercase', 'Password must include an uppercase letter');
  if (!/[0-9]/.test(pw)) return _say('ui_js.validation.password_number', 'Password must include a number');
  if (!/[^a-zA-Z0-9]/.test(pw)) return _say('ui_js.validation.password_special', 'Password must include a special character');
  return null;
}

/** Return a 0–4 strength score + label for UI indicators. */
export function passwordStrength(pw) {
  if (!pw) return { score: 0, label: '' };
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/[0-9]/.test(pw)) score++;
  if (/[^a-zA-Z0-9]/.test(pw)) score++;
  score = Math.min(4, score);
  const labels = [
    ['ui_js.validation.strength_too_weak', 'Too weak'],
    ['ui_js.validation.strength_weak', 'Weak'],
    ['ui_js.validation.strength_fair', 'Fair'],
    ['ui_js.validation.strength_strong', 'Strong'],
    ['ui_js.validation.strength_very_strong', 'Very strong'],
  ];
  return { score, label: _say(labels[score][0], labels[score][1]) };
}
