/**
 * Interactive On-Screen Virtual QWERTY Keyboard (inspired by Entertrained Screenshot 2).
 * Highlights the exact next physical key (plus opposite Shift key when uppercase/symbol needed)
 * and renders subtle finger-zone guides.
 */

const ROWS = [
  [
    { k: '`', shift: '~', f: 'lp' }, { k: '1', shift: '!', f: 'lp' }, { k: '2', shift: '@', f: 'lr' },
    { k: '3', shift: '#', f: 'lm' }, { k: '4', shift: '$', f: 'li' }, { k: '5', shift: '%', f: 'li' },
    { k: '6', shift: '^', f: 'ri' }, { k: '7', shift: '&', f: 'ri' }, { k: '8', shift: '*', f: 'rm' },
    { k: '9', shift: '(', f: 'rr' }, { k: '0', shift: ')', f: 'rp' }, { k: '-', shift: '_', f: 'rp' },
    { k: '=', shift: '+', f: 'rp' }, { k: 'Backspace', label: 'Backspace', cls: 'w-20', f: 'rp' },
  ],
  [
    { k: 'Tab', label: 'Tab 译', cls: 'w-15', f: 'lp' },
    { k: 'q', f: 'lp' }, { k: 'w', f: 'lr' }, { k: 'e', f: 'lm' }, { k: 'r', f: 'li' }, { k: 't', f: 'li' },
    { k: 'y', f: 'ri' }, { k: 'u', f: 'ri' }, { k: 'i', f: 'rm' }, { k: 'o', f: 'rr' }, { k: 'p', f: 'rp' },
    { k: '[', shift: '{', f: 'rp' }, { k: ']', shift: '}', f: 'rp' }, { k: '\\', shift: '|', cls: 'w-15', f: 'rp' },
  ],
  [
    { k: 'CapsLock', label: 'CapsLock', cls: 'w-18', f: 'lp' },
    { k: 'a', f: 'lp' }, { k: 's', f: 'lr' }, { k: 'd', f: 'lm' }, { k: 'f', f: 'li', homing: true }, { k: 'g', f: 'li' },
    { k: 'h', f: 'ri' }, { k: 'j', f: 'ri', homing: true }, { k: 'k', f: 'rm' }, { k: 'l', f: 'rr' },
    { k: ';', shift: ':', f: 'rp' }, { k: "'", shift: '"', f: 'rp' }, { k: 'Enter', label: 'Enter', cls: 'w-23', f: 'rp' },
  ],
  [
    { k: 'ShiftLeft', label: 'Shift', cls: 'w-23', f: 'lp' },
    { k: 'z', f: 'lp' }, { k: 'x', f: 'lr' }, { k: 'c', f: 'lm' }, { k: 'v', f: 'li' }, { k: 'b', f: 'li' },
    { k: 'n', f: 'ri' }, { k: 'm', f: 'ri' }, { k: ',', shift: '<', f: 'rm' }, { k: '.', shift: '>', f: 'rr' },
    { k: '/', shift: '?', f: 'rp' }, { k: 'ShiftRight', label: 'Shift', cls: 'w-23', f: 'rp' },
  ],
  [
    { k: 'Control', label: 'Ctrl', cls: 'w-15' },
    { k: 'Alt', label: 'Alt', cls: 'w-15' },
    { k: ' ', label: 'Space', cls: 'w-space' },
    { k: 'AltRight', label: 'Alt', cls: 'w-15' },
  ],
];

// Build lookup table: character -> { keyId, needShift, hand }
const CHAR_TO_KEY = new Map();
for (const row of ROWS) {
  for (const item of row) {
    if (item.k.length === 1) {
      const hand = (item.f || '').startsWith('l') ? 'L' : 'R';
      CHAR_TO_KEY.set(item.k, { keyId: item.k, needShift: false, hand });
      if (item.k >= 'a' && item.k <= 'z') {
        CHAR_TO_KEY.set(item.k.toUpperCase(), { keyId: item.k, needShift: true, hand });
      }
      if (item.shift) {
        CHAR_TO_KEY.set(item.shift, { keyId: item.k, needShift: true, hand });
      }
    }
  }
}
CHAR_TO_KEY.set('\n', { keyId: 'Enter', needShift: false, hand: 'R' });
CHAR_TO_KEY.set(' ', { keyId: ' ', needShift: false, hand: 'R' });

export class VirtualKeyboard {
  constructor(container, { fingerHints = true } = {}) {
    this.container = container;
    this.keyEls = new Map();
    this.activeNextEls = [];
    this._render(fingerHints);
  }

  _render(fingerHints) {
    this.container.innerHTML = '';
    this.container.classList.toggle('finger-hints', !!fingerHints);
    this.keyEls.clear();

    for (const row of ROWS) {
      const rowEl = document.createElement('div');
      rowEl.className = 'kb-row';
      for (const item of row) {
        const el = document.createElement('div');
        el.className = `kb-key ${item.cls || ''} ${item.homing ? 'homing' : ''}`.trim();
        if (item.f) el.dataset.finger = item.f;
        el.textContent = item.label || item.k;
        rowEl.appendChild(el);
        this.keyEls.set(item.k, el);
      }
      this.container.appendChild(rowEl);
    }
  }

  setFingerHints(on) {
    this.container.classList.toggle('finger-hints', !!on);
  }

  highlightNext(expectedChar) {
    for (const el of this.activeNextEls) el.classList.remove('is-next');
    this.activeNextEls = [];
    if (!expectedChar) return;

    const info = CHAR_TO_KEY.get(expectedChar);
    if (!info) return;

    const mainEl = this.keyEls.get(info.keyId);
    if (mainEl) {
      mainEl.classList.add('is-next');
      this.activeNextEls.push(mainEl);
    }
    if (info.needShift) {
      // Opposite hand Shift key for ergonomic touch typing
      const shiftId = info.hand === 'L' ? 'ShiftRight' : 'ShiftLeft';
      const shiftEl = this.keyEls.get(shiftId);
      if (shiftEl) {
        shiftEl.classList.add('is-next');
        this.activeNextEls.push(shiftEl);
      }
    }
  }

  flashKey(key, isError = false) {
    const info = CHAR_TO_KEY.get(key) || CHAR_TO_KEY.get((key || '').toLowerCase());
    const id = info ? info.keyId : key;
    const el = this.keyEls.get(id);
    if (!el) return;
    const cls = isError ? 'is-error' : 'is-pressed';
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 120);
  }

  setHeld(keyId, held) {
    const el = this.keyEls.get(keyId);
    if (!el) return;
    el.classList.toggle('is-pressed', !!held);
  }
}
