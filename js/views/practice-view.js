/**
 * Practice Workspace View: Dual Typing / Reading Mode + Auto-Pagination + Bilingual Subtitles
 * + Virtual Keyboard + Sound Synth + Click/Select Lookup + TTS + IME Support.
 */

import {
  addSession,
  clearHotBackupSync,
  getBook,
  getChapter,
  getProgress,
  saveProgress,
  updateBook,
  writeHotBackupSync,
} from '../db.js';
import { closeLookupPopover, openLookupPopover } from '../learning/lookup.js';
import { tts } from '../learning/tts.js';
import { closeVocabDrawer, openVocabDrawer } from '../learning/vocab.js';
import { store } from '../store.js';
import { soundEngine } from '../typing/audio.js';
import { TypingEngine } from '../typing/engine.js';
import { VirtualKeyboard } from '../typing/keyboard.js';
import { isCjkChar } from '../typing/normalizer.js';
import { WorkspaceRenderer } from '../typing/renderer.js';
import {
  escapeHtml,
  openModal,
  paginateParagraphs,
  showToast,
  todayKey,
  uid,
} from '../utils.js';

const SUBTITLE_MODES = [
  { id: 'hidden', tag: '隐', label: '盲打隐藏（按住 Tab 偷看）' },
  { id: 'current', tag: '跟', label: '当前段跟随显示' },
  { id: 'reveal', tag: '完', label: '敲完段落后揭晓译文' },
  { id: 'always', tag: '全', label: '全文双语对照' },
];

export async function renderPracticeView(root, { bookId, chapterIndex = 0, pageIndex = 0, initialMode = 'typing' }) {
  const book = await getBook(bookId);
  if (!book) {
    root.innerHTML = `<div class="container"><div class="empty-state"><h3>未找到书籍</h3><a href="#/books" class="btn btn-primary">返回书架</a></div></div>`;
    return () => {};
  }

  const safeChIdx = Math.max(0, Math.min((book.chapterCount || 1) - 1, Number(chapterIndex) || 0));
  const chapter = await getChapter(bookId, safeChIdx);
  if (!chapter || !chapter.paragraphs?.length) {
    root.innerHTML = `<div class="container"><div class="empty-state"><h3>该章节暂无正文内容</h3><a href="#/book/${encodeURIComponent(bookId)}" class="btn btn-primary">返回书籍详情</a></div></div>`;
    return () => {};
  }

  // Update lastOpenedAt
  book.lastOpenedAt = Date.now();
  updateBook(book).catch(() => {});

  const wpp = store.settings.wordsPerPage || 280;
  const pages = paginateParagraphs(chapter.paragraphs, wpp);

  let prog = (await getProgress(bookId)) || {
    bookId,
    chapterIndex: safeChIdx,
    pageIndex: 0,
    chapterParaIndex: 0,
    paraIndex: 0,
    charIndex: 0,
    completedChapters: {},
    chapterProgress: {},
  };

  const savedChProg = prog.chapterProgress?.[safeChIdx];
  let resolvedPageIdx = Number(pageIndex);
  // If wordsPerPage changed since last save, locate the page that owns the absolute `chapterParaIndex`!
  if (
    savedChProg &&
    savedChProg.chapterParaIndex != null &&
    !savedChProg.pageCompleted &&
    savedChProg.wordsPerPageUsed &&
    savedChProg.wordsPerPageUsed !== wpp &&
    resolvedPageIdx === (savedChProg.pageIndex || 0)
  ) {
    const foundPg = pages.findIndex(
      (pg) => savedChProg.chapterParaIndex >= pg.startPara && savedChProg.chapterParaIndex <= pg.endPara,
    );
    if (foundPg >= 0) resolvedPageIdx = foundPg;
  }

  const safePageIdx = Math.max(0, Math.min(pages.length - 1, resolvedPageIdx || 0));
  const curPage = pages[safePageIdx];

  let mode = initialMode === 'reading' ? 'reading' : 'typing';
  let isFocused = true;
  let lookupOpen = false;
  let composing = false;
  let sessionSaved = false;
  let activeSessionId = uid('ses');
  let saveTimer = null;
  let metricsTimer = null;

  const engine = new TypingEngine(curPage.paragraphs, {
    smartPunctuation: store.settings.smartPunctuation,
    forgiveAccents: store.settings.forgiveAccents,
    stopOnError: store.settings.stopOnError,
    requireEnterForNewline: store.settings.requireEnterForNewline,
  });

  // Restore saved cursor using absolute `chapterParaIndex` first (pagination-resilient!), falling back to local `paraIndex`
  if (savedChProg && !savedChProg.pageCompleted) {
    if (
      savedChProg.chapterParaIndex != null &&
      savedChProg.chapterParaIndex >= curPage.startPara &&
      savedChProg.chapterParaIndex <= curPage.endPara
    ) {
      engine.restorePosition(savedChProg.chapterParaIndex - curPage.startPara, savedChProg.charIndex || 0);
    } else if (savedChProg.pageIndex === safePageIdx) {
      engine.restorePosition(savedChProg.paraIndex || 0, savedChProg.charIndex || 0);
    }
  }

  const subModeInfo = () => SUBTITLE_MODES.find((m) => m.id === store.settings.subtitleMode) || SUBTITLE_MODES[1];
  const hasPrevPage = safePageIdx > 0 || safeChIdx > 0;
  const hasNextPage = safePageIdx < pages.length - 1 || safeChIdx < (book.chapterCount || 1) - 1;

  root.innerHTML = `
    <div class="workspace ${mode === 'reading' ? 'is-reading' : ''} ${!store.settings.showKeyboard ? 'no-kb' : ''} ${store.settings.typedStyle === 'green' ? 'typed-green' : ''}" id="ws-root">
      <!-- Secondary Status Bar -->
      <div class="subbar">
        <div class="subbar-crumb">
          <a href="#/book/${encodeURIComponent(book.id)}" class="crumb-book" title="${escapeHtml(book.title)}">${escapeHtml(book.title)}</a>
          <span class="crumb-sep">/</span>
          <button type="button" class="crumb-ch-btn" id="btn-ch-picker" title="切换章节">
            <span class="crumb-ch-text">${escapeHtml(chapter.title)}</span>
            <span style="opacity:0.6;">▾</span>
          </button>
          <span class="crumb-page-badge" title="当前章节自动分页">第 ${safePageIdx + 1} / ${pages.length} 页</span>
        </div>

        <div class="subbar-metrics">
          <span class="metric-pill state-paused" id="m-state">${mode === 'reading' ? 'READING' : 'PAUSED'}</span>
          <span class="metric-pill" id="m-done">0% done</span>
          <span class="metric-pill" id="m-wpm">- wpm</span>
          <span class="metric-pill" id="m-acc">- % acc</span>
          <div class="mode-switch" role="group" aria-label="切换模式">
            <button type="button" id="btn-mode-typing" class="${mode === 'typing' ? 'active' : ''}" title="打字模式">⌨️ 打字</button>
            <button type="button" id="btn-mode-reading" class="${mode === 'reading' ? 'active' : ''}" title="阅读模式">📖 阅读</button>
          </div>
        </div>
      </div>

      <!-- Focus Canvas -->
      <div class="stage-wrap" id="stage-wrap">
        <div class="focus-banner hidden" id="focus-banner">当前已暂停失焦 · 点击页面任意处继续打字</div>
        <h2 class="chapter-banner">${escapeHtml(chapter.title)}${pages.length > 1 ? ` · Page ${safePageIdx + 1}/${pages.length}` : ''}</h2>

        <div class="typing-viewport" id="typing-viewport"></div>
        <div id="page-done-slot" style="width:100%;max-width:var(--typing-width);"></div>

        <input type="text" class="ime-sink" id="ime-sink" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="打字输入捕获框" />
        <div class="ime-preview hidden" id="ime-preview"></div>

        <!-- On-screen Virtual Keyboard -->
        <div class="kb-dock ${mode === 'reading' || !store.settings.showKeyboard ? 'hidden' : ''}" id="kb-dock"></div>
      </div>

      <!-- Left / Right Page Navigation Chevrons -->
      <button type="button" class="nav-chevron prev" id="btn-prev-page" ${!hasPrevPage ? 'disabled' : ''} title="上一页 / 上一章">
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 18l-6-6 6-6"/></svg>
      </button>
      <button type="button" class="nav-chevron next" id="btn-next-page" ${!hasNextPage ? 'disabled' : ''} title="下一页 / 下一章">
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18l6-6-6-6"/></svg>
      </button>

      <!-- Left Floating Quick Rail -->
      <div class="side-rail">
        <button type="button" class="rail-btn ${store.settings.soundEnabled ? 'active' : ''}" id="rail-sound" title="开关打字音效">
          <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 8v4h3.5L11 15.5v-11L6.5 8H3z"/><path d="M14 7a4 4 0 0 1 0 6M16.2 4.8a7 7 0 0 1 0 10.4"/></svg>
        </button>
        <button type="button" class="rail-btn ${store.settings.showKeyboard ? 'active' : ''}" id="rail-kb" title="显示 / 隐藏屏幕键盘">
          <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="2" y="4.5" width="16" height="11" rx="2"/><path d="M5 8h1M8 8h1M11 8h1M14 8h1M5 11h1M14 11h1M7.5 12.5h5"/></svg>
        </button>
        <button type="button" class="rail-btn ${book.isBilingual ? 'accent-on' : ''}" id="rail-sub" title="切换双语字幕模式 (Shift+Tab) · 按住 Tab 偷看">
          <span style="font-size:13px;font-weight:700;">译</span>
          <span class="rail-tag" id="rail-sub-tag">${subModeInfo().tag}</span>
        </button>
        <button type="button" class="rail-btn ${store.settings.ttsAutoSpeakSentence ? 'active' : ''}" id="rail-tts" title="朗读当前段 (Ctrl+Enter)">
          <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="8" cy="7" r="3"/><path d="M3 16c0-2.5 2.2-4 5-4s5 1.5 5 4M14 6.5c1 .9 1.5 2 1.5 3.5s-.5 2.6-1.5 3.5M16.2 4.5c1.5 1.4 2.3 3.3 2.3 5.5s-.8 4.1-2.3 5.5"/></svg>
        </button>
        <button type="button" class="rail-btn" id="rail-vocab" title="打开生词本侧栏">
          <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 3.5A1.5 1.5 0 0 1 5.5 2h9A1.5 1.5 0 0 1 16 3.5v13a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 16.5v-13z"/><path d="M7 6.5h6M7 10h6M7 13.5h3.5"/></svg>
        </button>
        <button type="button" class="rail-btn" id="rail-help" title="快捷键与操作指南">
          <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="10" cy="10" r="7.5"/><path d="M8.2 7.8a2 2 0 1 1 2.8 1.8c-.7.3-1 .8-1 1.6M10 14.2h.01"/></svg>
        </button>
      </div>
    </div>
  `;

  const wsRoot = root.querySelector('#ws-root');
  const viewport = root.querySelector('#typing-viewport');
  const imeSink = root.querySelector('#ime-sink');
  const imePreview = root.querySelector('#ime-preview');
  const focusBanner = root.querySelector('#focus-banner');
  const kbDock = root.querySelector('#kb-dock');
  const doneSlot = root.querySelector('#page-done-slot');
  const mState = root.querySelector('#m-state');
  const mDone = root.querySelector('#m-done');
  const mWpm = root.querySelector('#m-wpm');
  const mAcc = root.querySelector('#m-acc');

  const keyboard = new VirtualKeyboard(kbDock, { fingerHints: store.settings.keyboardFingerHints });

  // Extract sentence containing a clicked word inside a paragraph
  const getSentenceForWord = (paraText, word) => {
    const clean = String(paraText || '');
    if (!clean) return '';
    const idx = clean.toLowerCase().indexOf((word || '').toLowerCase());
    if (idx < 0) return clean.slice(0, 260);
    // Split on sentence boundaries . ! ? 。！？
    const parts = clean.split(/(?<=[.!?。！？]["”’」』]?)\s+/);
    let offset = 0;
    for (const s of parts) {
      if (idx >= offset && idx <= offset + s.length + 1) return s.trim();
      offset += s.length + 1;
    }
    return clean.slice(0, 260);
  };

  const triggerLookup = (term, paraIdx, rect) => {
    const para = curPage.paragraphs[paraIdx] || curPage.paragraphs[engine.currentParaIndex] || {};
    engine.pause();
    lookupOpen = true;
    updateMetricsUI();
    openLookupPopover({
      term,
      sentence: getSentenceForWord(para.text || '', term),
      translation: para.translation || '',
      lang: book.language || 'en',
      bookId: book.id,
      bookTitle: book.title,
      chapterTitle: chapter.title,
      anchorRect: rect,
      onClose: () => {
        lookupOpen = false;
        if (mode === 'typing') focusTyping();
      },
    });
  };

  const renderer = new WorkspaceRenderer(viewport, {
    onWordClick: (word, paraIdx, rect) => triggerLookup(word, paraIdx, rect),
    onSpeakPara: (_pIdx, p) => {
      tts.speak(p.text || '', book.language || 'en');
    },
  });

  // Also support dragging mouse to select multi-word phrase or Japanese words!
  const handleMouseUpSelection = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const text = sel.toString().trim();
    if (!text || text.length > 140) return;
    const anchorEl = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
    if (!anchorEl || !viewport.contains(anchorEl)) return;
    const paraEl = anchorEl.closest?.('.para-block');
    const paraIdx = paraEl ? Number(paraEl.dataset.para) : engine.currentParaIndex;
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width > 0) {
      triggerLookup(text, paraIdx, rect);
    }
  };
  viewport.addEventListener('mouseup', handleMouseUpSelection);

  const computeChapterDoneChars = () => {
    let charsBeforePage = 0;
    for (let i = 0; i < safePageIdx; i++) charsBeforePage += pages[i].charCount;
    return Math.min(chapter.charCount, charsBeforePage + engine.cursor);
  };

  const buildProgressSnapshot = (pageCompleted = false) => {
    const chDone = computeChapterDoneChars();
    const isLastPageOfCh = safePageIdx === pages.length - 1;
    const chapterParaIndex = curPage.startPara + engine.currentParaIndex;
    const chProg = { ...(prog.chapterProgress || {}) };
    chProg[safeChIdx] = {
      doneChars: pageCompleted && isLastPageOfCh ? chapter.charCount : chDone,
      totalChars: chapter.charCount,
      pageIndex: safePageIdx,
      chapterParaIndex,
      paraIndex: engine.currentParaIndex,
      charIndex: engine.currentCharInPara,
      wordsPerPageUsed: wpp,
      pageCompleted,
    };
    const completedChapters = { ...(prog.completedChapters || {}) };
    if (pageCompleted && isLastPageOfCh) {
      completedChapters[safeChIdx] = true;
    }
    return {
      bookId: book.id,
      chapterIndex: safeChIdx,
      pageIndex: safePageIdx,
      chapterParaIndex,
      paraIndex: engine.currentParaIndex,
      charIndex: engine.currentCharInPara,
      completedChapters,
      chapterProgress: chProg,
      updatedAt: Date.now(),
    };
  };

  const buildSessionSnapshot = () => {
    const m = engine.getMetrics();
    if (engine.totalKeystrokes < 10 || m.durationSec < 2) return null;
    return {
      id: activeSessionId,
      bookId: book.id,
      bookTitle: book.title,
      chapterIndex: safeChIdx,
      date: todayKey(),
      timestamp: Date.now(),
      durationSec: m.durationSec,
      chars: engine.correctKeystrokes,
      words: Math.round(engine.correctKeystrokes / 5),
      errors: engine.errorKeystrokes,
      wpm: m.wpm,
      acc: m.acc,
      errorKeys: { ...engine.errorKeys },
    };
  };

  const persistProgress = async (pageCompleted = false) => {
    prog = buildProgressSnapshot(pageCompleted);
    await saveProgress(prog);
    clearHotBackupSync();
    window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'progress', bookId: book.id } }));
  };

  const scheduleProgressSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { persistProgress(false).catch(() => {}); }, 600);
  };

  const recordSessionIfNeeded = async () => {
    if (sessionSaved) return;
    const ses = buildSessionSnapshot();
    if (!ses) return;
    sessionSaved = true;
    await addSession(ses);
    window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'session', bookId: book.id } }));
  };

  // Zero-loss synchronous flush on tab hide / F5 refresh / tab close
  const flushSyncBeforeExit = () => {
    if (engine.totalKeystrokes === 0 && engine.cursor === 0) return;
    engine.pause();
    const progSnap = buildProgressSnapshot(engine.isFinished);
    const sesSnap = sessionSaved ? null : buildSessionSnapshot();
    writeHotBackupSync({ progress: progSnap, session: sesSnap });
    // Also attempt async IDB write immediately (succeeds on visibilitychange; hot-backup covers abrupt close)
    saveProgress(progSnap).then(() => {
      if (!sesSnap) clearHotBackupSync();
    }).catch(() => {});
    if (sesSnap) {
      sessionSaved = true;
      addSession(sesSnap).then(() => clearHotBackupSync()).catch(() => {});
    }
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') flushSyncBeforeExit();
  };
  const onPageHide = () => flushSyncBeforeExit();
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('beforeunload', onPageHide);

  const updateMetricsUI = () => {
    if (mode === 'reading') {
      mState.textContent = 'READING';
      mState.className = 'metric-pill state-reading';
      mDone.textContent = `${safePageIdx + 1}/${pages.length} page`;
      return;
    }
    const m = engine.getMetrics();
    if (m.isFinished) {
      mState.textContent = 'DONE';
      mState.className = 'metric-pill state-typing';
    } else if (m.isPaused || !isFocused || lookupOpen) {
      mState.textContent = 'PAUSED';
      mState.className = 'metric-pill state-paused';
    } else {
      mState.textContent = 'TYPING';
      mState.className = 'metric-pill state-typing';
    }
    mDone.textContent = `${m.pct}% done`;
    mWpm.textContent = m.wpm > 0 ? `${m.wpm} wpm` : '- wpm';
    mAcc.textContent = engine.totalKeystrokes > 0 ? `${m.acc}% acc` : '- % acc';
  };

  const syncKeyboardHint = () => {
    const it = engine.currentItem;
    keyboard.highlightNext(it ? it.char : null);
  };

  const goPage = async (targetCh, targetPg) => {
    await persistProgress(engine.isFinished);
    await recordSessionIfNeeded();
    location.hash = `#/practice/${encodeURIComponent(book.id)}/${targetCh}/${targetPg}${mode === 'reading' ? '?mode=reading' : ''}`;
  };

  const goNext = () => {
    if (safePageIdx < pages.length - 1) goPage(safeChIdx, safePageIdx + 1);
    else if (safeChIdx < (book.chapterCount || 1) - 1) goPage(safeChIdx + 1, 0);
  };

  const goPrev = () => {
    if (safePageIdx > 0) goPage(safeChIdx, safePageIdx - 1);
    else if (safeChIdx > 0) goPage(safeChIdx - 1, 0);
  };

  const showPageCompleteCard = async () => {
    await persistProgress(true);
    await recordSessionIfNeeded();
    if (store.settings.soundEnabled) soundEngine.playSuccess(store.settings.soundVolume);
    const m = engine.getMetrics();
    const isLastChPage = safePageIdx === pages.length - 1;
    const nextLabel = !isLastChPage
      ? `进入第 ${safePageIdx + 2} 页 →`
      : safeChIdx < book.chapterCount - 1
        ? '进入下一章 →'
        : '返回书籍详情';

    doneSlot.innerHTML = `
      <div class="chapter-done-card">
        <h3>🎉 ${isLastChPage ? '本章练习完成！' : `第 ${safePageIdx + 1} 页完成！`}</h3>
        <p style="color:var(--text-muted);margin:0 0 16px;">
          速度 <strong>${m.wpm || 0} WPM</strong> · 准确率 <strong>${m.acc}%</strong> · 用时 <strong>${m.durationSec}s</strong>
        </p>
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary" id="btn-done-next">${nextLabel}</button>
          <button type="button" class="btn" id="btn-done-retry">重新练习本页</button>
        </div>
      </div>
    `;
    doneSlot.querySelector('#btn-done-next')?.addEventListener('click', () => {
      if (hasNextPage) goNext();
      else location.hash = `#/book/${encodeURIComponent(book.id)}`;
    });
    doneSlot.querySelector('#btn-done-retry')?.addEventListener('click', () => {
      location.hash = `#/practice/${encodeURIComponent(book.id)}/${safeChIdx}/${safePageIdx}?r=${Date.now()}`;
    });
  };

  const applyFocusVisual = (focused) => {
    isFocused = focused;
    const shouldBlur = mode === 'typing' && !focused && !lookupOpen && store.settings.blurOnUnfocus && !engine.isFinished;
    viewport.classList.toggle('blurred', shouldBlur);
    focusBanner.classList.toggle('hidden', !shouldBlur);
    if (!focused) engine.pause();
    updateMetricsUI();
  };

  const focusTyping = () => {
    if (mode !== 'typing') return;
    applyFocusVisual(true);
    try { imeSink.focus({ preventScroll: true }); } catch {}
  };

  const renderMode = async () => {
    doneSlot.innerHTML = '';
    wsRoot.classList.toggle('is-reading', mode === 'reading');
    root.querySelector('#btn-mode-typing').classList.toggle('active', mode === 'typing');
    root.querySelector('#btn-mode-reading').classList.toggle('active', mode === 'reading');
    kbDock.classList.toggle('hidden', mode === 'reading' || !store.settings.showKeyboard);

    if (mode === 'typing') {
      renderer.renderTyping(engine, {
        settings: store.settings,
        vocabSet: store.runtime.vocabSet,
        isBilingual: book.isBilingual,
      });
      syncKeyboardHint();
      focusTyping();
    } else {
      engine.pause();
      applyFocusVisual(true);
      await renderer.renderReading(curPage.paragraphs, {
        settings: store.settings,
        vocabSet: store.runtime.vocabSet,
        isBilingual: book.isBilingual,
      });
    }
    updateMetricsUI();
  };

  const handleEngineResult = (res, keyForVisual) => {
    if (res.changedIndices?.length) {
      renderer.patchChars(res.changedIndices);
    }
    renderer.syncActiveParagraph();
    renderer.updateCaret({ scroll: true, caretStyle: store.settings.caretStyle });
    syncKeyboardHint();
    updateMetricsUI();

    if (keyForVisual) {
      keyboard.flashKey(keyForVisual, !res.ok);
    }

    if (store.settings.soundEnabled) {
      if (res.ok) {
        soundEngine.playKey({
          profile: store.settings.soundProfile,
          volume: store.settings.soundVolume,
          isSpace: keyForVisual === ' ',
          isEnter: keyForVisual === '\n',
        });
      } else {
        soundEngine.playError(store.settings.soundVolume);
      }
    }

    if (res.completedParaIdx >= 0 && store.settings.ttsAutoSpeakSentence) {
      const donePara = curPage.paragraphs[res.completedParaIdx];
      if (donePara?.text) tts.speak(donePara.text, book.language || 'en');
    }

    scheduleProgressSave();
    if (res.finished) {
      showPageCompleteCard();
    }
  };

  // ---------- Keyboard & IME Listeners ----------

  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      closeLookupPopover();
      closeVocabDrawer();
      return;
    }

    // Ignore when typing inside another input/textarea (e.g. modal)
    const active = document.activeElement;
    if (active && active !== imeSink && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)) {
      return;
    }

    // Tab = Hold to peek current paragraph translation; Shift+Tab = Cycle subtitle mode
    // Prevent default on every Tab keydown (including repeats) so browser focus never shifts!
    if (e.key === 'Tab') {
      const modalOpen = !document.getElementById('modal-root')?.classList.contains('hidden');
      if (modalOpen) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.shiftKey) {
        if (!e.repeat) cycleSubtitleMode();
        return;
      }
      if (mode === 'typing' && book.isBilingual) {
        renderer.setPeekActive(true);
        keyboard.setHeld('Tab', true);
      }
      return;
    }

    // Ctrl + Enter = Speak current paragraph via TTS (zero browser conflict on Windows/macOS)
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === 'Enter') {
      e.preventDefault();
      const curP = curPage.paragraphs[engine.currentParaIndex];
      if (curP?.text) tts.speak(curP.text, book.language || 'en');
      return;
    }

    // Ctrl + / = Open keyboard shortcuts help modal
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === '/') {
      e.preventDefault();
      root.querySelector('#rail-help')?.click();
      return;
    }

    // Mode guard
    if (mode !== 'typing' || lookupOpen || composing || e.isComposing) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (!isFocused) {
      focusTyping();
    }

    if (engine.isFinished) {
      if (e.key === 'Enter' && hasNextPage) {
        e.preventDefault();
        goNext();
      }
      return;
    }

    if (e.key === 'Backspace') {
      e.preventDefault();
      const res = engine.backspace();
      if (res.changedIndices.length) {
        renderer.patchChars(res.changedIndices);
        renderer.syncActiveParagraph();
        renderer.updateCaret({ scroll: true });
        syncKeyboardHint();
        updateMetricsUI();
        keyboard.flashKey('Backspace', false);
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      const res = engine.inputChar('\n');
      handleEngineResult(res, '\n');
      return;
    }

    // If next expected character is CJK / Kana, let the hidden imeSink receive OS IME composition!
    const nextChar = engine.currentItem?.char;
    if (isCjkChar(nextChar) && e.key.length === 1) {
      if (document.activeElement !== imeSink) {
        try { imeSink.focus({ preventScroll: true }); } catch {}
      }
      return;
    }

    if (e.key.length === 1) {
      e.preventDefault();
      const res = engine.inputChar(e.key);
      handleEngineResult(res, e.key);
    }
  };

  const onKeyUp = (e) => {
    if (e.key === 'Tab') {
      const modalOpen = !document.getElementById('modal-root')?.classList.contains('hidden');
      if (!modalOpen) e.preventDefault();
      renderer.setPeekActive(false);
      keyboard.setHeld('Tab', false);
    }
  };

  // Native OS IME handling (Japanese / Chinese light novels)
  const onCompStart = () => {
    composing = true;
    imePreview.classList.remove('hidden');
  };
  const onCompUpdate = (e) => {
    imePreview.textContent = e.data || imeSink.value || '';
  };
  const onCompEnd = (e) => {
    composing = false;
    imePreview.classList.add('hidden');
    imePreview.textContent = '';
    const committed = e.data || imeSink.value || '';
    imeSink.value = '';
    if (committed && mode === 'typing' && !lookupOpen) {
      const res = engine.inputText(committed);
      handleEngineResult(res, '');
    }
  };
  const onSinkInput = () => {
    // Fallback for mobile / paste / non-composition CJK input
    if (composing) return;
    const val = imeSink.value;
    if (val && mode === 'typing' && !lookupOpen) {
      imeSink.value = '';
      const res = engine.inputText(val);
      handleEngineResult(res, '');
    }
  };

  imeSink.addEventListener('compositionstart', onCompStart);
  imeSink.addEventListener('compositionupdate', onCompUpdate);
  imeSink.addEventListener('compositionend', onCompEnd);
  imeSink.addEventListener('input', onSinkInput);

  const onWinBlur = () => {
    renderer.setPeekActive(false);
    keyboard.setHeld('Tab', false);
    applyFocusVisual(false);
  };
  const onWinResize = () => renderer.updateCaret({ scroll: false });

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWinBlur);
  window.addEventListener('resize', onWinResize);

  root.querySelector('#stage-wrap').addEventListener('click', (e) => {
    if (e.target.closest?.('.word-span, button, a, .lookup-popover, .chapter-done-card')) return;
    if (mode === 'typing' && !lookupOpen) focusTyping();
  });
  focusBanner.addEventListener('click', () => focusTyping());

  // ---------- Controls & Quick Rail ----------

  root.querySelector('#btn-mode-typing').addEventListener('click', () => {
    if (mode !== 'typing') { mode = 'typing'; renderMode(); }
  });
  root.querySelector('#btn-mode-reading').addEventListener('click', () => {
    if (mode !== 'reading') { mode = 'reading'; renderMode(); }
  });
  root.querySelector('#btn-prev-page').addEventListener('click', goPrev);
  root.querySelector('#btn-next-page').addEventListener('click', goNext);

  root.querySelector('#btn-ch-picker').addEventListener('click', () => {
    const chs = book.chaptersMeta || [];
    const html = `
      <div class="chapter-list" style="max-height:60vh;overflow-y:auto;">
        ${chs
          .map(
            (c) => `
              <div class="chapter-row ${c.index === safeChIdx ? 'current' : ''}" data-pick-ch="${c.index}">
                <div class="chapter-title">${escapeHtml(c.title)}</div>
                <div class="chapter-pages">${c.pageCount || 1} pages</div>
              </div>
            `,
          )
          .join('')}
      </div>
    `;
    openModal('快速切换章节', html, (modalEl, close) => {
      modalEl.querySelectorAll('[data-pick-ch]').forEach((row) => {
        row.addEventListener('click', () => {
          close();
          goPage(Number(row.dataset.pickCh), 0);
        });
      });
    });
  });

  const cycleSubtitleMode = () => {
    const idx = SUBTITLE_MODES.findIndex((m) => m.id === store.settings.subtitleMode);
    const next = SUBTITLE_MODES[(idx + 1) % SUBTITLE_MODES.length];
    store.saveSettings({ subtitleMode: next.id });
    renderer.setSubtitleMode(next.id);
    const tagEl = root.querySelector('#rail-sub-tag');
    if (tagEl) tagEl.textContent = next.tag;
    showToast(`双语字幕：${next.label}`, 'info', 1800);
  };

  root.querySelector('#rail-sound').addEventListener('click', (e) => {
    const next = !store.settings.soundEnabled;
    store.saveSettings({ soundEnabled: next });
    e.currentTarget.classList.toggle('active', next);
    showToast(next ? '已开启打字音效' : '已静音', 'info', 1500);
    if (mode === 'typing') focusTyping();
  });

  root.querySelector('#rail-kb').addEventListener('click', (e) => {
    const next = !store.settings.showKeyboard;
    store.saveSettings({ showKeyboard: next });
    e.currentTarget.classList.toggle('active', next);
    wsRoot.classList.toggle('no-kb', !next);
    kbDock.classList.toggle('hidden', mode === 'reading' || !next);
    setTimeout(() => renderer.updateCaret({ scroll: false }), 50);
    if (mode === 'typing') focusTyping();
  });

  root.querySelector('#rail-sub').addEventListener('click', () => {
    cycleSubtitleMode();
    if (mode === 'typing') focusTyping();
  });

  root.querySelector('#rail-tts').addEventListener('click', () => {
    const curP = curPage.paragraphs[engine.currentParaIndex];
    if (curP?.text) {
      tts.speak(curP.text, book.language || 'en');
      showToast('正在朗读当前段落…', 'info', 1600);
    }
    if (mode === 'typing') focusTyping();
  });

  root.querySelector('#rail-vocab').addEventListener('click', () => {
    engine.pause();
    updateMetricsUI();
    openVocabDrawer({
      bookId: book.id,
      onClose: () => { if (mode === 'typing') focusTyping(); },
    });
  });

  root.querySelector('#rail-help').addEventListener('click', () => {
    engine.pause();
    const helpHtml = `
      <div style="display:flex;flex-direction:column;gap:10px;font-size:13.5px;">
        <div style="display:flex;justify-content:space-between;"><span>临时偷看当前段双语译文</span><span>按住 <kbd>Tab</kbd></span></div>
        <div style="display:flex;justify-content:space-between;"><span>循环切换 4 种双语字幕模式</span><span><kbd>Shift</kbd> + <kbd>Tab</kbd></span></div>
        <div style="display:flex;justify-content:space-between;"><span>朗读当前正在敲的段落</span><span><kbd>Ctrl</kbd> + <kbd>Enter</kbd></span></div>
        <div style="display:flex;justify-content:space-between;"><span>打开此快捷键指南</span><span><kbd>Ctrl</kbd> + <kbd>/</kbd></span></div>
        <div style="display:flex;justify-content:space-between;"><span>点词查释义 / AI 语境精讲</span><span>单击单词或拖动划选短语</span></div>
        <div style="display:flex;justify-content:space-between;"><span>关闭查词弹窗或侧边栏</span><span><kbd>Esc</kbd></span></div>
        <div style="display:flex;justify-content:space-between;"><span>切换打字与阅读模式</span><span>点击右上角 ⌨️ / 📖 开关</span></div>
        <p style="color:var(--text-muted);font-size:12.5px;margin:8px 0 0;">
          提示：查词时 WPM 计时器会自动静默暂停，绝不污染你的真实打字速度统计。
        </p>
      </div>
    `;
    openModal('快捷键与操作指南', helpHtml);
  });

  // React to vocab updates (highlight newly saved words in text immediately!)
  const onVocabUpdated = () => {
    renderer.refreshVocabHighlights(store.runtime.vocabSet, store.settings.highlightVocabInText);
  };
  store.addEventListener('vocab', onVocabUpdated);

  // Refresh live WPM timer once per second while active
  metricsTimer = setInterval(() => {
    if (mode === 'typing' && !engine.paused && !engine.isFinished) updateMetricsUI();
  }, 1000);

  await renderMode();

  // Cleanup hook when leaving this route (awaited by main.js so Bookshelf immediately reflects latest chars)
  return async () => {
    if (saveTimer) clearTimeout(saveTimer);
    if (metricsTimer) clearInterval(metricsTimer);
    closeLookupPopover();
    closeVocabDrawer();
    tts.stop();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWinBlur);
    window.removeEventListener('resize', onWinResize);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('beforeunload', onPageHide);
    store.removeEventListener('vocab', onVocabUpdated);
    if (engine.totalKeystrokes > 0 || engine.cursor > 0) {
      await persistProgress(engine.isFinished).catch(() => {});
      await recordSessionIfNeeded().catch(() => {});
    }
  };
}
