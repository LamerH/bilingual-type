/**
 * Deterministic Typing State Machine for a single paginated page.
 * Handles direct Latin typing, Japanese/CJK IME commits, smart punctuation,
 * backspace, unpolluted active WPM timer, accuracy, and per-key error stats.
 */

import { matchesExpectedChar, normalizeForTyping } from './normalizer.js';

export class TypingEngine {
  /**
   * @param {Array<{text:string, translation?:string, rubyHtml?:string, isHeading?:boolean}>} paragraphs
   * @param {object} opts
   */
  constructor(paragraphs, opts = {}) {
    this.opts = {
      smartPunctuation: true,
      forgiveAccents: true,
      stopOnError: false,
      requireEnterForNewline: true,
      ...opts,
    };

    this.paragraphs = paragraphs.map((p, idx) => ({
      ...p,
      localIdx: idx,
      targetText: normalizeForTyping(p.text, { smartPunctuation: this.opts.smartPunctuation }),
    }));

    // Flatten into indexed items: { char, isNewline, paraIdx, charInPara }
    this.items = [];
    this.paraRanges = []; // [{ start, end, textEnd }]

    this.paragraphs.forEach((p, pIdx) => {
      const start = this.items.length;
      const chars = Array.from(p.targetText);
      for (let c = 0; c < chars.length; c++) {
        this.items.push({ char: chars[c], isNewline: false, paraIdx: pIdx, charInPara: c });
      }
      const textEnd = this.items.length;
      // Add paragraph return marker `↵` between paragraphs (not after the final paragraph of the page)
      if (pIdx < this.paragraphs.length - 1) {
        this.items.push({ char: '\n', isNewline: true, paraIdx: pIdx, charInPara: chars.length });
      }
      this.paraRanges.push({ start, textEnd, end: this.items.length });
    });

    this.states = new Uint8Array(this.items.length); // 0 = untyped, 1 = ok, 2 = err
    this.cursor = 0;

    // Session metrics
    this.activeMs = 0;
    this.lastInputTs = 0;
    this.paused = true;
    this.totalKeystrokes = 0;
    this.correctKeystrokes = 0;
    this.errorKeystrokes = 0;
    this.errorKeys = {}; // { 't': 3, ... }
    this.completedParas = new Set();
  }

  /**
   * Restore cursor to a saved (paraIdx, charInPara) on this page.
   */
  restorePosition(paraIdx = 0, charInPara = 0) {
    const safePara = Math.max(0, Math.min(this.paraRanges.length - 1, paraIdx));
    const range = this.paraRanges[safePara];
    if (!range) return;
    const targetCursor = Math.min(range.end, range.start + Math.max(0, charInPara));
    for (let i = 0; i < targetCursor; i++) {
      this.states[i] = 1;
    }
    this.cursor = targetCursor;
    for (let p = 0; p < safePara; p++) this.completedParas.add(p);
  }

  get totalChars() {
    return this.items.length;
  }

  get isFinished() {
    return this.items.length > 0 && this.cursor >= this.items.length;
  }

  get currentItem() {
    return this.items[this.cursor] || null;
  }

  get currentParaIndex() {
    if (this.items.length === 0) return 0;
    if (this.cursor >= this.items.length) return this.paragraphs.length - 1;
    return this.items[this.cursor].paraIdx;
  }

  get currentCharInPara() {
    const it = this.currentItem;
    return it ? it.charInPara : 0;
  }

  pause() {
    if (!this.paused && this.lastInputTs) {
      const delta = Date.now() - this.lastInputTs;
      if (delta > 0 && delta < 4000) this.activeMs += delta;
    }
    this.paused = true;
    this.lastInputTs = 0;
  }

  _tickActiveClock() {
    const now = Date.now();
    if (!this.paused && this.lastInputTs) {
      const delta = now - this.lastInputTs;
      // Ignore pauses longer than 4s (thinking / reading translation)
      if (delta > 0 && delta < 4000) {
        this.activeMs += delta;
      }
    }
    this.paused = false;
    this.lastInputTs = now;
  }

  /**
   * Process a single typed character (or '\n' for Enter).
   * Returns { changedIndices, ok, finished, completedParaIdx, expectedChar }.
   */
  inputChar(ch) {
    if (this.isFinished) return { changedIndices: [], ok: true, finished: true, completedParaIdx: -1 };
    this._tickActiveClock();

    const item = this.items[this.cursor];
    let ok = false;

    if (item.isNewline) {
      ok = ch === '\n' || (!this.opts.requireEnterForNewline && ch === ' ');
    } else {
      ok = matchesExpectedChar(ch, item.char, this.opts);
    }

    this.totalKeystrokes++;
    const idx = this.cursor;
    const changedIndices = [idx];
    let completedParaIdx = -1;

    if (ok) {
      this.correctKeystrokes++;
      this.states[idx] = 1;
      this.cursor++;
    } else {
      this.errorKeystrokes++;
      const errKey = item.isNewline ? 'enter' : item.char.toLowerCase();
      if (/^[a-z0-9]$/.test(errKey)) {
        this.errorKeys[errKey] = (this.errorKeys[errKey] || 0) + 1;
      }
      this.states[idx] = 2;
      if (!this.opts.stopOnError) {
        this.cursor++;
      }
    }

    // Check if we just finished a paragraph's text
    const pRange = this.paraRanges[item.paraIdx];
    if (pRange && this.cursor >= pRange.textEnd && !this.completedParas.has(item.paraIdx)) {
      this.completedParas.add(item.paraIdx);
      completedParaIdx = item.paraIdx;
    }

    if (this.isFinished) {
      this.pause();
    }

    return {
      changedIndices,
      ok,
      finished: this.isFinished,
      completedParaIdx,
      expectedChar: item.char,
    };
  }

  /**
   * Process multi-character IME commit (Japanese / Chinese input method).
   */
  inputText(str) {
    const chars = Array.from(str || '');
    const allChanged = [];
    let allOk = true;
    let completedParaIdx = -1;
    let finished = false;
    for (const ch of chars) {
      if (this.isFinished) break;
      const res = this.inputChar(ch);
      allChanged.push(...res.changedIndices);
      if (!res.ok) allOk = false;
      if (res.completedParaIdx >= 0) completedParaIdx = res.completedParaIdx;
      finished = res.finished;
    }
    return { changedIndices: allChanged, ok: allOk, finished, completedParaIdx };
  }

  backspace() {
    if (this.cursor === 0 && this.states[0] === 0) return { changedIndices: [] };
    // If stopOnError held cursor on an error char, clear that error first
    if (this.cursor < this.items.length && this.states[this.cursor] === 2) {
      this.states[this.cursor] = 0;
      return { changedIndices: [this.cursor] };
    }
    if (this.cursor > 0) {
      this.cursor--;
      this.states[this.cursor] = 0;
      return { changedIndices: [this.cursor] };
    }
    return { changedIndices: [] };
  }

  getMetrics() {
    // Live active time including current burst up to 3.5s
    let ms = this.activeMs;
    if (!this.paused && this.lastInputTs) {
      const delta = Date.now() - this.lastInputTs;
      if (delta > 0 && delta < 3500) ms += delta;
    }
    const mins = ms / 60000;
    const wpm = mins >= 0.03 ? Math.round((this.correctKeystrokes / 5) / mins) : 0;
    const acc = this.totalKeystrokes > 0
      ? Math.round((this.correctKeystrokes / this.totalKeystrokes) * 100)
      : 100;
    const pct = this.items.length > 0 ? Math.round((this.cursor / this.items.length) * 100) : 0;
    return {
      wpm: Math.min(260, wpm),
      acc,
      pct,
      doneChars: this.cursor,
      totalChars: this.items.length,
      durationSec: Math.round(ms / 1000),
      isPaused: this.paused,
      isFinished: this.isFinished,
    };
  }
}
