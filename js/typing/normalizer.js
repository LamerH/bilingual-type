/**
 * Smart text & punctuation normalizer for effortless foreign-language typing.
 * Converts typographic curly quotes, Unicode ellipses, and dashes into standard keyboard inputs
 * while preserving Japanese/CJK characters cleanly for IME input.
 */

const CHAR_MAP = {
  '\u2018': "'",  // ‘
  '\u2019': "'",  // ’
  '\u201a': "'",  // ‚
  '\u2032': "'",  // ′
  '\u201c': '"',  // “
  '\u201d': '"',  // ”
  '\u201e': '"',  // „
  '\u00ab': '"',  // «
  '\u00bb': '"',  // »
  '\u2013': '-',  // –
  '\u2014': '-',  // —
  '\u2015': '-',  // ―
  '\u2212': '-',  // −
  '\u00a0': ' ',  // NBSP
  '\u2009': ' ',  // thin space
  '\u202f': ' ',  // narrow NBSP
};

/**
 * Normalize a paragraph string for typing target.
 * Returns normalized string (note: `…` expands to `...` when smartPunctuation is on).
 */
export function normalizeForTyping(text, { smartPunctuation = true } = {}) {
  let s = String(text || '').replace(/\r\n?/g, ' ').replace(/\t/g, ' ');
  if (!smartPunctuation) return s.trim();

  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\u2026') {
      out += '...';
    } else if (CHAR_MAP[ch]) {
      out += CHAR_MAP[ch];
    } else if (ch === '\u2500' && s[i + 1] === '\u2500') {
      // Double box dash ──
      out += '-';
      i++;
    } else {
      out += ch;
    }
  }
  return out.replace(/ {2,}/g, ' ').trim();
}

function stripDiacritics(ch) {
  return ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Check whether user input char matches expected char.
 */
export function matchesExpectedChar(inputChar, expectedChar, { smartPunctuation = true, forgiveAccents = true } = {}) {
  if (inputChar === expectedChar) return true;
  if (smartPunctuation) {
    const normIn = CHAR_MAP[inputChar] || inputChar;
    const normExp = CHAR_MAP[expectedChar] || expectedChar;
    if (normIn === normExp) return true;
  }
  if (forgiveAccents && expectedChar.length === 1 && inputChar.length === 1) {
    const baseExp = stripDiacritics(expectedChar);
    const baseIn = stripDiacritics(inputChar);
    if (baseExp && baseExp === baseIn) return true;
  }
  return false;
}

/**
 * Detect whether a character is CJK / Japanese Kana requiring OS IME rather than direct Latin keydown.
 */
export function isCjkChar(ch) {
  if (!ch) return false;
  return /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch);
}
