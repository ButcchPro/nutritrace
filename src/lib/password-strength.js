/**
 * password-strength.js — lazy-loaded zxcvbn-ts wrapper.
 *
 * zxcvbn dictionaries are ~150 KB combined. Loading them up-front bloats
 * the main bundle, but a strength meter is only needed on a few password
 * inputs (Wizard, Profile, AcceptInvite, admin add-user). Dynamic-import
 * keeps them out of the initial chunk and behind a one-shot promise.
 *
 * Usage:
 *   import { estimate } from '../lib/password-strength.js';
 *   const result = await estimate('hunter2');
 *   // result = { score, feedback: { warning, suggestions }, crackTimes, ... }
 */

import { get } from 'svelte/store';
import { _ } from 'svelte-i18n';

let _ready = null;
let _zxcvbn = null;
let _zxcvbnOptions = null;
let _enTranslations = null;

const STRENGTH_LABEL_KEYS = [
  'ui_misc.password_strength.labels.very_weak',
  'ui_misc.password_strength.labels.weak',
  'ui_misc.password_strength.labels.fair',
  'ui_misc.password_strength.labels.strong',
  'ui_misc.password_strength.labels.very_strong',
];

const ZXCVBN_WARNING_KEYS = {
  straightRow: 'ui_misc.password_strength.zxcvbn.warnings.straight_row',
  keyPattern: 'ui_misc.password_strength.zxcvbn.warnings.key_pattern',
  simpleRepeat: 'ui_misc.password_strength.zxcvbn.warnings.simple_repeat',
  extendedRepeat: 'ui_misc.password_strength.zxcvbn.warnings.extended_repeat',
  sequences: 'ui_misc.password_strength.zxcvbn.warnings.sequences',
  recentYears: 'ui_misc.password_strength.zxcvbn.warnings.recent_years',
  dates: 'ui_misc.password_strength.zxcvbn.warnings.dates',
  topTen: 'ui_misc.password_strength.zxcvbn.warnings.top_ten',
  topHundred: 'ui_misc.password_strength.zxcvbn.warnings.top_hundred',
  common: 'ui_misc.password_strength.zxcvbn.warnings.common',
  similarToCommon: 'ui_misc.password_strength.zxcvbn.warnings.similar_to_common',
  wordByItself: 'ui_misc.password_strength.zxcvbn.warnings.word_by_itself',
  namesByThemselves: 'ui_misc.password_strength.zxcvbn.warnings.names_by_themselves',
  commonNames: 'ui_misc.password_strength.zxcvbn.warnings.common_names',
  userInputs: 'ui_misc.password_strength.zxcvbn.warnings.user_inputs',
  pwned: 'ui_misc.password_strength.zxcvbn.warnings.pwned',
};

const ZXCVBN_SUGGESTION_KEYS = {
  l33t: 'ui_misc.password_strength.zxcvbn.suggestions.l33t',
  reverseWords: 'ui_misc.password_strength.zxcvbn.suggestions.reverse_words',
  allUppercase: 'ui_misc.password_strength.zxcvbn.suggestions.all_uppercase',
  capitalization: 'ui_misc.password_strength.zxcvbn.suggestions.capitalization',
  dates: 'ui_misc.password_strength.zxcvbn.suggestions.dates',
  recentYears: 'ui_misc.password_strength.zxcvbn.suggestions.recent_years',
  associatedYears: 'ui_misc.password_strength.zxcvbn.suggestions.associated_years',
  sequences: 'ui_misc.password_strength.zxcvbn.suggestions.sequences',
  repeated: 'ui_misc.password_strength.zxcvbn.suggestions.repeated',
  longerKeyboardPattern: 'ui_misc.password_strength.zxcvbn.suggestions.longer_keyboard_pattern',
  anotherWord: 'ui_misc.password_strength.zxcvbn.suggestions.another_word',
  useWords: 'ui_misc.password_strength.zxcvbn.suggestions.use_words',
  noNeed: 'ui_misc.password_strength.zxcvbn.suggestions.no_need',
  pwned: 'ui_misc.password_strength.zxcvbn.suggestions.pwned',
};

function _localizeMessages(translator, keys) {
  return Object.fromEntries(
    Object.entries(keys).map(([name, messageKey]) => [name, translator(messageKey)]),
  );
}

function _zxcvbnTranslations() {
  const translator = get(_);
  return {
    ..._enTranslations,
    warnings: _localizeMessages(translator, ZXCVBN_WARNING_KEYS),
    suggestions: _localizeMessages(translator, ZXCVBN_SUGGESTION_KEYS),
  };
}

async function _load() {
  if (_zxcvbn) return _zxcvbn;
  if (!_ready) {
    _ready = (async () => {
      const [{ zxcvbnOptions, zxcvbn }, common, en] = await Promise.all([
        import('@zxcvbn-ts/core'),
        import('@zxcvbn-ts/language-common'),
        import('@zxcvbn-ts/language-en'),
      ]);
      _enTranslations = en.translations;
      _zxcvbnOptions = zxcvbnOptions;
      zxcvbnOptions.setOptions({
        dictionary: { ...common.dictionary, ...en.dictionary },
        graphs: common.adjacencyGraphs,
      });
      _zxcvbn = zxcvbn;
      return zxcvbn;
    })();
  }
  return _ready;
}

/**
 * Estimate password strength.
 * @param {string} password
 * @param {string[]} [userInputs] — extra strings (username, email, name) to
 *   bias against. Anything in this list scores worse if echoed in the password.
 * @returns {Promise<{ score:0|1|2|3|4, feedback:{warning:string,suggestions:string[]} }>}
 */
export async function estimate(password, userInputs = []) {
  if (!password) return { score: 0, feedback: { warning: '', suggestions: [] } };
  const fn = await _load();
  _zxcvbnOptions.setOptions({ translations: _zxcvbnTranslations() });
  return fn(password, userInputs);
}

/** Localized score (0-4) labels for UI display, read from the active locale. */
export function getStrengthLabels() {
  const translator = get(_);
  return STRENGTH_LABEL_KEYS.map((key) => translator(key));
}
export const STRENGTH_COLORS = ['#ef4444', '#f97316', '#f59e0b', '#10b981', '#059669'];

/** Server-enforced minimum score when policy='strong'. zxcvbn 3 = "strong". */
export const STRONG_MIN_SCORE = 3;
