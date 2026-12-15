/**
 * High-Performance Incremental DOM Renderer for Typing & Reading Workspace.
 *
 * Key design choices:
 * - Renders only ONE paginated page (~200-400 words) at a time -> crisp 120fps.
 * - Groups Latin word characters into clickable `.word-span` elements so click-to-lookup
 *   and in-text vocabulary highlighting work seamlessly without touching typing speed.
 * - Updates only the 1~2 changed character spans on each keystroke (O(1) DOM ops).
 * - Smooth hardware-accelerated caret positioned via translate3d().
 */

import { getAssetUrl } from '../db.js';
import { escapeHtml } from '../utils.js';

const WORD_TOKEN_RE = /([A-Za-zÀ-ÖØ-öø-ÿ]+(?:['’-][A-Za-zÀ-ÖØ-öø-ÿ]+)*)|([^A-Za-zÀ-ÖØ-öø-ÿ]+)/g;

export class WorkspaceRenderer {
  constructor(viewportEl, { onWordClick, onSpeakPara, onTranslatePara } = {}) {
    this.viewport = viewportEl;
    this.onWordClick = onWordClick || (() => {});
    this.onSpeakPara = onSpeakPara || (() => {});
    this.onTranslatePara = onTranslatePara || (() => {});

    this.charEls = [];
    this.paraBlocks = [];
    this.transEls = [];
    this.caretEl = null;
    this.mode = 'typing';
    this.subtitleMode = 'current';
    this.peekActive = false;
    this.engine = null;
  }

  /**
   * Render Typing Mode for the active page's TypingEngine.
   */
  renderTyping(engine, { settings, vocabSet = new Set(), isBilingual = false } = {}) {
    this.mode = 'typing';
    this.engine = engine;
    this.subtitleMode = settings.subtitleMode || 'current';
    this.charEls = new Array(engine.totalChars);
    this.paraBlocks = [];
    this.transEls = [];

    this.viewport.innerHTML = '';

    // Floating hardware-accelerated caret
    this.caretEl = document.createElement('div');
    this.caretEl.className = `caret style-${settings.caretStyle || 'bar'} blink`;
    this.viewport.appendChild(this.caretEl);

    const frag = document.createDocumentFragment();
    let globalIdx = 0;

    engine.paragraphs.forEach((p, pIdx) => {
      const block = document.createElement('div');
      block.className = 'para-block';
      block.dataset.para = String(pIdx);

      // Right-hover mini tools (Speak / Peek translation)
      const tools = document.createElement('div');
      tools.className = 'para-tools';
      const speakBtn = document.createElement('button');
      speakBtn.type = 'button';
      speakBtn.className = 'para-tool-btn';
      speakBtn.title = '朗读本段';
      speakBtn.textContent = '🔊';
      speakBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onSpeakPara(pIdx, p);
      });
      tools.appendChild(speakBtn);

      if (p.translation) {
        const peekBtn = document.createElement('button');
        peekBtn.type = 'button';
        peekBtn.className = 'para-tool-btn';
        peekBtn.title = '展开/收起本段译文';
        peekBtn.textContent = '译';
        peekBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const tEl = this.transEls[pIdx];
          if (tEl) tEl.classList.toggle('peek-visible');
        });
        tools.appendChild(peekBtn);
      }
      block.appendChild(tools);

      // Optional Japanese furigana guide strip above paragraph
      if (p.rubyHtml) {
        const rubyDiv = document.createElement('div');
        rubyDiv.className = 'para-ruby-strip';
        rubyDiv.innerHTML = p.rubyHtml;
        block.appendChild(rubyDiv);
      }

      // Source typing line (split into word spans + individual char spans)
      const srcEl = document.createElement('div');
      srcEl.className = 'para-src';

      const tokens = p.targetText.match(WORD_TOKEN_RE) || [];
      for (const tok of tokens) {
        const isWord = /^[A-Za-zÀ-ÖØ-öø-ÿ]/.test(tok);
        const chars = Array.from(tok);

        if (isWord) {
          const wordSpan = document.createElement('span');
          const cleanWord = tok.replace(/^['’-]+|['’-]+$/g, '');
          const isVocab = settings.highlightVocabInText && vocabSet.has(cleanWord.toLowerCase());
          wordSpan.className = isVocab ? 'word-span is-vocab' : 'word-span';
          wordSpan.dataset.word = cleanWord;
          wordSpan.dataset.para = String(pIdx);

          for (const ch of chars) {
            const sp = document.createElement('span');
            sp.className = this._charClass(engine.states[globalIdx], false);
            sp.textContent = ch;
            this.charEls[globalIdx] = sp;
            wordSpan.appendChild(sp);
            globalIdx++;
          }
          srcEl.appendChild(wordSpan);
        } else {
          for (const ch of chars) {
            const sp = document.createElement('span');
            sp.className = this._charClass(engine.states[globalIdx], false);
            sp.textContent = ch;
            this.charEls[globalIdx] = sp;
            srcEl.appendChild(sp);
            globalIdx++;
          }
        }
      }

      // Paragraph return glyph `↵` (if not final paragraph of page)
      if (pIdx < engine.paragraphs.length - 1) {
        const retSp = document.createElement('span');
        retSp.className = this._charClass(engine.states[globalIdx], true);
        retSp.textContent = '↵';
        this.charEls[globalIdx] = retSp;
        srcEl.appendChild(retSp);
        globalIdx++;
      }

      block.appendChild(srcEl);

      // Bilingual translation subtitle
      let transEl = null;
      if (isBilingual && p.translation) {
        const transRow = document.createElement('div');
        transRow.className = 'para-trans-row';
        transEl = document.createElement('div');
        transEl.className = 'para-trans';
        transEl.textContent = p.translation;
        transRow.appendChild(transEl);
        block.appendChild(transRow);
      }

      this.paraBlocks.push(block);
      this.transEls.push(transEl);
      frag.appendChild(block);
    });

    this.viewport.appendChild(frag);
    this._bindWordClick();
    this.syncActiveParagraph();
    this.updateCaret({ scroll: true });
  }

  /**
   * Render comfortable Reading Mode (shows full illustrations, <ruby>, bilingual subtitles, click/select lookup).
   */
  async renderReading(paragraphs, { settings, vocabSet = new Set(), isBilingual = false } = {}) {
    this.mode = 'reading';
    this.engine = null;
    this.charEls = [];
    this.paraBlocks = [];
    this.transEls = [];
    this.caretEl = null;

    this.viewport.innerHTML = '';
    const frag = document.createDocumentFragment();

    for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
      const p = paragraphs[pIdx];

      if (settings.readingShowImages && p.images && p.images.length) {
        for (const aid of p.images) {
          const url = await getAssetUrl(aid);
          if (url) {
            const fig = document.createElement('div');
            fig.className = 'reading-img-block';
            fig.innerHTML = `<img src="${url}" alt="illustration" loading="lazy" />`;
            frag.appendChild(fig);
          }
        }
      }

      const block = document.createElement('div');
      block.className = 'para-block';
      block.dataset.para = String(pIdx);

      const tools = document.createElement('div');
      tools.className = 'para-tools';
      const speakBtn = document.createElement('button');
      speakBtn.type = 'button';
      speakBtn.className = 'para-tool-btn';
      speakBtn.title = '朗读本段';
      speakBtn.textContent = '🔊';
      speakBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onSpeakPara(pIdx, p);
      });
      tools.appendChild(speakBtn);
      block.appendChild(tools);

      const srcEl = document.createElement('div');
      srcEl.className = 'para-src';
      if (p.rubyHtml) {
        srcEl.innerHTML = p.rubyHtml;
      } else {
        const tokens = (p.text || '').match(WORD_TOKEN_RE) || [];
        for (const tok of tokens) {
          if (/^[A-Za-zÀ-ÖØ-öø-ÿ]/.test(tok)) {
            const span = document.createElement('span');
            const clean = tok.replace(/^['’-]+|['’-]+$/g, '');
            const isVocab = settings.highlightVocabInText && vocabSet.has(clean.toLowerCase());
            span.className = isVocab ? 'word-span is-vocab' : 'word-span';
            span.dataset.word = clean;
            span.dataset.para = String(pIdx);
            span.textContent = tok;
            srcEl.appendChild(span);
          } else {
            srcEl.appendChild(document.createTextNode(tok));
          }
        }
      }
      block.appendChild(srcEl);

      if (isBilingual && p.translation && settings.readingShowTrans) {
        const transRow = document.createElement('div');
        transRow.className = 'para-trans-row';
        const transEl = document.createElement('div');
        transEl.className = 'para-trans';
        transEl.textContent = p.translation;
        transRow.appendChild(transEl);
        block.appendChild(transRow);
      }

      this.paraBlocks.push(block);
      frag.appendChild(block);

      if (settings.readingShowImages && p.trailingImages && p.trailingImages.length) {
        for (const aid of p.trailingImages) {
          const url = await getAssetUrl(aid);
          if (url) {
            const fig = document.createElement('div');
            fig.className = 'reading-img-block';
            fig.innerHTML = `<img src="${url}" alt="illustration" loading="lazy" />`;
            frag.appendChild(fig);
          }
        }
      }
    }

    this.viewport.appendChild(frag);
    this._bindWordClick();
  }

  _bindWordClick() {
    this.viewport.onclick = (e) => {
      // If user dragged to select a multi-word phrase, let mouseup selection handler handle it
      const sel = window.getSelection();
      if (sel && sel.toString().trim().length > 0) return;

      const wordEl = e.target.closest?.('.word-span');
      if (!wordEl) return;
      const word = wordEl.dataset.word;
      const paraIdx = Number(wordEl.dataset.para);
      if (word) {
        e.stopPropagation();
        this.onWordClick(word, paraIdx, wordEl.getBoundingClientRect());
      }
    };
  }

  _charClass(state, isRet) {
    let cls = isRet ? 'ch ret' : 'ch';
    if (state === 1) cls += ' ok';
    else if (state === 2) cls += ' err';
    return cls;
  }

  /**
   * O(1) incremental character state update after keystroke.
   */
  patchChars(indices) {
    if (!this.engine) return;
    for (const idx of indices) {
      const el = this.charEls[idx];
      const item = this.engine.items[idx];
      if (el && item) {
        el.className = this._charClass(this.engine.states[idx], item.isNewline);
      }
    }
  }

  setSubtitleMode(mode) {
    this.subtitleMode = mode;
    this.syncActiveParagraph();
  }

  setPeekActive(on) {
    if (this.peekActive === on) return;
    this.peekActive = on;
    this.syncActiveParagraph();
  }

  syncActiveParagraph() {
    if (this.mode !== 'typing' || !this.engine) return;
    const activePara = this.engine.currentParaIndex;

    this.paraBlocks.forEach((blk, idx) => {
      blk.classList.toggle('is-active', idx === activePara);
      const transEl = this.transEls[idx];
      if (!transEl) return;

      let show = false;
      if (this.subtitleMode === 'always') {
        show = true;
      } else if (this.subtitleMode === 'current') {
        show = idx <= activePara;
      } else if (this.subtitleMode === 'reveal') {
        show = this.engine.completedParas.has(idx);
      } else {
        // 'hidden'
        show = false;
      }

      if (this.peekActive && idx === activePara) {
        transEl.classList.remove('hidden-trans');
        transEl.classList.add('peek-visible');
      } else {
        transEl.classList.remove('peek-visible');
        transEl.classList.toggle('hidden-trans', !show);
      }
    });
  }

  refreshVocabHighlights(vocabSet, enabled) {
    this.viewport.querySelectorAll('.word-span').forEach((el) => {
      const w = (el.dataset.word || '').toLowerCase();
      el.classList.toggle('is-vocab', !!(enabled && vocabSet.has(w)));
    });
  }

  updateCaret({ scroll = true, caretStyle = null } = {}) {
    if (this.mode !== 'typing' || !this.caretEl || !this.engine) return;
    if (caretStyle) {
      this.caretEl.className = `caret style-${caretStyle} blink`;
    }

    const total = this.engine.totalChars;
    if (total === 0) {
      this.caretEl.style.display = 'none';
      return;
    }

    const isEnd = this.engine.cursor >= total;
    const targetEl = this.charEls[isEnd ? total - 1 : this.engine.cursor];
    if (!targetEl) return;

    const vpRect = this.viewport.getBoundingClientRect();
    const chRect = targetEl.getBoundingClientRect();
    const x = (isEnd ? chRect.right : chRect.left) - vpRect.left + this.viewport.scrollLeft;
    const y = chRect.top - vpRect.top + this.viewport.scrollTop;

    this.caretEl.style.display = 'block';
    if (this.caretEl.classList.contains('style-underline')) {
      this.caretEl.style.width = `${Math.max(10, chRect.width)}px`;
      this.caretEl.style.transform = `translate3d(${x}px, ${y + chRect.height - 2}px, 0)`;
    } else if (this.caretEl.classList.contains('style-block')) {
      this.caretEl.style.width = `${Math.max(10, chRect.width)}px`;
      this.caretEl.style.height = `${chRect.height}px`;
      this.caretEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    } else {
      this.caretEl.style.width = '2.5px';
      this.caretEl.style.height = `${Math.max(20, chRect.height * 0.92)}px`;
      this.caretEl.style.transform = `translate3d(${x - 1}px, ${y + chRect.height * 0.04}px, 0)`;
    }

    // Keep typing cursor smoothly positioned in the upper-middle comfort zone (~35%)
    if (scroll) {
      const relY = chRect.top - vpRect.top;
      const comfortTop = vpRect.height * 0.25;
      const comfortBot = vpRect.height * 0.52;
      if (relY < comfortTop || relY > comfortBot) {
        const targetScroll = Math.max(0, y - vpRect.height * 0.34);
        this.viewport.scrollTo({ top: targetScroll, behavior: 'smooth' });
      }
    }
  }
}
