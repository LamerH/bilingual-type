/**
 * 3-Tier Click-to-Lookup & Context AI Popover:
 *   Tier 1: 0ms Sharded Local Offline ECDICT EN-ZH Dictionary + Lemmatizer (zero CORS risk!)
 *   Tier 2: CORS-verified Free Online Translation (MyMemory, Access-Control-Allow-Origin: *) for phrases / rare / JA words
 *   Tier 3: BYOK Streaming AI Context Explain (word + full sentence + original book translation)
 */

import { findVocabByTerm, getAllVocab, getDictCache, putDictCache, saveVocabItem } from '../db.js';
import { store } from '../store.js';
import { escapeHtml, showToast, uid } from '../utils.js';
import { isAiConfigured, streamContextExplain } from './ai.js';
import { lookupLocalEnZhAll } from './local-dict.js';
import { tts } from './tts.js';

let activeAbort = null;
let activeOnClose = null;

function withTimeout(promise, ms = 4500) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

/**
 * CORS-verified free translation supplement via MyMemory API (Access-Control-Allow-Origin: *).
 */
async function fetchMyMemoryZh(text, fromLang = 'en') {
  const src = ['en', 'ja', 'fr', 'de', 'es'].includes(fromLang) ? fromLang : 'en';
  if (src === 'zh') return '';
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text.slice(0, 300))}&langpair=${src}|zh-CN`;
    const resp = await withTimeout(fetch(url), 4500);
    if (!resp.ok) return '';
    const json = await resp.json();
    const t = (json?.responseData?.translatedText || '').trim();
    if (!t || t.toUpperCase().includes('MYMEMORY WARNING') || t.toLowerCase() === text.toLowerCase()) {
      return '';
    }
    return t;
  } catch {
    return '';
  }
}

export function closeLookupPopover() {
  if (activeAbort) {
    activeAbort.abort();
    activeAbort = null;
  }
  const pop = document.getElementById('lookup-popover');
  if (pop) {
    pop.classList.add('hidden');
    pop.innerHTML = '';
  }
  if (activeOnClose) {
    const cb = activeOnClose;
    activeOnClose = null;
    cb();
  }
}

function positionPopover(pop, rect) {
  const margin = 12;
  const popW = Math.min(410, window.innerWidth - margin * 2);
  let left = rect.left + rect.width / 2 - popW / 2;
  left = Math.max(margin, Math.min(window.innerWidth - popW - margin, left));

  let top = rect.bottom + 10;
  const estH = 310;
  if (top + estH > window.innerHeight - margin && rect.top - estH > margin) {
    top = Math.max(margin, rect.top - estH - 10);
  } else {
    top = Math.min(top, window.innerHeight - 220);
  }
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(Math.max(60, top))}px`;
}

/**
 * Open the lookup popover for a word or selected phrase.
 */
export async function openLookupPopover({
  term,
  sentence = '',
  translation = '',
  lang = 'en',
  bookId = '',
  bookTitle = '',
  chapterTitle = '',
  anchorRect,
  onClose = () => {},
}) {
  const cleanTerm = String(term || '').trim();
  if (!cleanTerm) return;

  closeLookupPopover();
  activeOnClose = onClose;

  const pop = document.getElementById('lookup-popover');
  if (!pop) return;

  const isSingleEnglishWord = lang === 'en' && /^[A-Za-z][A-Za-z'-]{0,36}$/.test(cleanTerm);
  const normKey = cleanTerm.toLowerCase();

  let state = {
    phonetic: '',
    entries: [],       // [{ lemma, phonetic, zh, relation, kind }]
    zh: '',
    zhSource: '',
    aiText: '',
    aiLoading: false,
    aiError: '',
    savedVocab: await findVocabByTerm(normKey),
    onlineLoading: false,
  };

  // Tier 1: Instant 0ms local sharded offline ECDICT EN-ZH dictionary (multi-entry homograph & lemma aware!)
  if (isSingleEnglishWord) {
    const localHits = await lookupLocalEnZhAll(cleanTerm);
    if (localHits.length) {
      state.entries = localHits;
      state.zhSource = '本地离线英汉词库 (ECDICT) · 0ms';
      // Prefer exact word phonetic if present, otherwise primary lemma's phonetic
      const exactHit = localHits.find((h) => h.lemma === normKey && h.phonetic);
      const rawPh = (exactHit?.phonetic || localHits[0].phonetic || '').trim();
      if (rawPh) {
        state.phonetic = rawPh.startsWith('/') ? rawPh : `/${rawPh}/`;
      }
      // Build concise combined summary string for quick vocab saving
      state.zh = localHits
        .map((h) => {
          const prefix = h.lemma !== normKey ? `[${h.lemma}${h.relation ? `·${h.relation}` : ''}] ` : (h.relation ? `[${h.relation}] ` : '');
          return prefix + h.zh.replace(/\n+/g, '；');
        })
        .join(' ｜ ');
    }
  }

  // Check IndexedDB cache if Tier 1 didn't hit
  const cacheKey = `${lang}::${normKey}`;
  if (!state.zh) {
    const cached = await getDictCache(cacheKey);
    if (cached?.data?.zh) {
      state.zh = cached.data.zh;
      state.zhSource = cached.data.zhSource || '本地缓存';
    }
  }

  const renderPop = () => {
    let zhHtml = '';
    if (state.entries.length > 0) {
      const blocksHtml = state.entries
        .map((h, idx) => {
          const isLemma = h.lemma !== normKey;
          const badge = isLemma
            ? `<span class="lookup-lemma-badge">${escapeHtml(h.lemma)}${h.relation ? ` · ${escapeHtml(h.relation)}` : ''}</span>`
            : h.relation
              ? `<span class="lookup-lemma-badge secondary">${escapeHtml(h.relation)}</span>`
              : '';
          const ph = isLemma && h.phonetic
            ? `<span class="lookup-mini-ph">/${escapeHtml(h.phonetic.replace(/^\/|\/$/g, ''))}/</span>`
            : '';
          const lines = h.zh
            .split(/\n+/)
            .filter(Boolean)
            .map((line) => `<div>${escapeHtml(line)}</div>`)
            .join('');
          return `
            <div class="lookup-entry ${idx > 0 ? 'secondary' : ''}">
              ${badge || ph ? `<div class="lookup-entry-head">${badge}${ph}</div>` : ''}
              ${lines}
            </div>
          `;
        })
        .join('');
      zhHtml = `
        <div class="lookup-trans-box">
          ${blocksHtml}
          <div class="lookup-source-tag">${escapeHtml(state.zhSource)}</div>
        </div>
      `;
    } else if (state.zh) {
      const zhLinesHtml = state.zh
        .split(/\n+/)
        .filter(Boolean)
        .map((line) => `<div>${escapeHtml(line)}</div>`)
        .join('');
      zhHtml = `
        <div class="lookup-trans-box">
          ${zhLinesHtml}
          <div class="lookup-source-tag">${escapeHtml(state.zhSource)}</div>
        </div>
      `;
    } else if (state.onlineLoading) {
      zhHtml = `<div class="lookup-trans-box" style="opacity:0.75;">正在查询在线翻译…</div>`;
    } else {
      zhHtml = `<div class="lookup-trans-box" style="opacity:0.75;">本地词库未收录该短语/生僻词，可点击下方「AI 语境精讲」获取精准释义。</div>`;
    }

    const aiBoxHtml = state.aiText || state.aiLoading || state.aiError
      ? `
        <div class="lookup-ai-box">
          ${state.aiError ? `<span style="color:var(--error);">${escapeHtml(state.aiError)}</span>` : escapeHtml(state.aiText || '正在结合当前原句与上下文分析…')}
        </div>
      `
      : '';

    pop.innerHTML = `
      <div class="lookup-head">
        <div>
          <div class="lookup-word">${escapeHtml(cleanTerm)}</div>
          ${state.phonetic ? `<div class="lookup-phonetic">${escapeHtml(state.phonetic)}</div>` : ''}
        </div>
        <div class="lookup-actions">
          <button type="button" class="icon-btn" id="lk-speak" title="朗读发音">🔊</button>
          <button type="button" class="btn btn-sm ${state.savedVocab ? 'btn-primary' : ''}" id="lk-save">
            ${state.savedVocab ? '★ 已收藏' : '☆ 收藏'}
          </button>
          <button type="button" class="icon-btn" id="lk-close" title="关闭 (Esc)">✕</button>
        </div>
      </div>

      ${zhHtml}

      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <button type="button" class="btn btn-sm btn-primary" id="lk-ai" ${state.aiLoading ? 'disabled' : ''}>
          ✨ ${state.aiLoading ? 'AI 解析中…' : 'AI 结合当前句精讲'}
        </button>
        ${!isAiConfigured() ? `<a href="#/settings" class="btn btn-sm btn-ghost" id="lk-go-settings">配置 Gemini / DeepSeek Key</a>` : ''}
      </div>

      ${aiBoxHtml}

      ${sentence ? `<div class="lookup-context"><strong>原句：</strong>${escapeHtml(sentence.slice(0, 220))}${sentence.length > 220 ? '…' : ''}</div>` : ''}
    `;

    pop.querySelector('#lk-close')?.addEventListener('click', closeLookupPopover);
    pop.querySelector('#lk-go-settings')?.addEventListener('click', closeLookupPopover);
    pop.querySelector('#lk-speak')?.addEventListener('click', () => {
      tts.speak(cleanTerm, lang);
    });

    pop.querySelector('#lk-save')?.addEventListener('click', async () => {
      const meaning = state.zh
        ? state.zh.replace(/\n+/g, '；')
        : state.aiText
          ? state.aiText.split('\n')[0].slice(0, 80)
          : '待补充释义';
      const now = Date.now();
      const item = {
        id: state.savedVocab?.id || uid('voc'),
        term: cleanTerm,
        normalized: normKey,
        phonetic: state.phonetic,
        meaning,
        enDefs: [],
        aiNote: state.aiText,
        sentence,
        translation,
        bookId,
        bookTitle,
        chapterTitle,
        lang,
        mastery: state.savedVocab?.mastery || 0,
        createdAt: state.savedVocab?.createdAt || now,
        updatedAt: now,
      };
      await saveVocabItem(item);
      state.savedVocab = item;
      const all = await getAllVocab();
      store.setVocabCache(all);
      window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'vocab' } }));
      showToast(`已加入生词本：${cleanTerm}`, 'success');
      renderPop();
    });

    pop.querySelector('#lk-ai')?.addEventListener('click', async () => {
      if (state.aiLoading) return;
      state.aiLoading = true;
      state.aiError = '';
      state.aiText = '';
      renderPop();
      activeAbort = new AbortController();
      try {
        await streamContextExplain(
          { term: cleanTerm, sentence, translation, lang },
          {
            signal: activeAbort.signal,
            onChunk: (delta) => {
              state.aiText += delta;
              const box = pop.querySelector('.lookup-ai-box');
              if (box) box.textContent = state.aiText;
            },
          },
        );
      } catch (err) {
        if (err.name !== 'AbortError') {
          state.aiError = err.message || 'AI 请求失败';
        }
      } finally {
        state.aiLoading = false;
        activeAbort = null;
        renderPop();
      }
    });
  };

  pop.classList.remove('hidden');
  renderPop();
  if (anchorRect) positionPopover(pop, anchorRect);

  // Tier 2: Async CORS-verified MyMemory fallback ONLY when offline dict didn't have a match
  if (store.settings.enableOnlineDict && !state.zh) {
    state.onlineLoading = true;
    renderPop();
    try {
      const translated = await fetchMyMemoryZh(cleanTerm, lang);
      if (translated) {
        state.zh = translated;
        state.zhSource = 'MyMemory 在线翻译 (CORS)';
        await putDictCache(cacheKey, { zh: state.zh, zhSource: state.zhSource });
      }
    } catch {} finally {
      state.onlineLoading = false;
      if (!pop.classList.contains('hidden')) renderPop();
    }
  }
}

document.addEventListener('mousedown', (e) => {
  const pop = document.getElementById('lookup-popover');
  if (!pop || pop.classList.contains('hidden')) return;
  if (!pop.contains(e.target) && !e.target.closest?.('.word-span')) {
    closeLookupPopover();
  }
});
