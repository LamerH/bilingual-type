/**
 * Bookshelf View (Home / Books) + Demo Seeding.
 */

import { getAllBooks, getAllProgress, getAssetUrl, saveFullBook } from '../db.js';
import { store } from '../store.js';
import {
  countWords,
  coverGradient,
  escapeHtml,
  estimateTypingTime,
  langLabel,
  paginateParagraphs,
} from '../utils.js';

const DEMO_SEEDED_KEY = 'bilingualtype_demos_seeded_v1';

export async function ensureDemoBooksSeeded(force = false) {
  if (!force && localStorage.getItem(DEMO_SEEDED_KEY)) return;
  try {
    const existing = await getAllBooks();
    if (!force && existing.length > 0) {
      localStorage.setItem(DEMO_SEEDED_KEY, '1');
      return;
    }
    const resp = await fetch('samples/demo-books.json');
    if (!resp.ok) return;
    const demos = await resp.json();
    const wpp = store.settings.wordsPerPage || 280;
    const baseTs = Date.now();

    for (let dIdx = 0; dIdx < demos.length; dIdx++) {
      const d = demos[dIdx];
      const chapters = [];
      const chaptersMeta = [];
      let totalWords = 0;
      let totalChars = 0;
      let totalPages = 0;

      d.chapters.forEach((ch, idx) => {
        const paragraphs = ch.paragraphs.map((p) => ({
          text: p.text,
          rubyHtml: p.rubyHtml || '',
          translation: p.translation || '',
          isHeading: !!p.isHeading,
          images: [],
          trailingImages: [],
        }));
        const wordCount = paragraphs.reduce((acc, p) => acc + countWords(p.text), 0);
        const charCount = paragraphs.reduce((acc, p) => acc + p.text.length, 0);
        const pageCount = Math.max(1, paginateParagraphs(paragraphs, wpp).length);
        totalWords += wordCount;
        totalChars += charCount;
        totalPages += pageCount;

        chapters.push({
          id: `${d.id}::${idx}`,
          bookId: d.id,
          index: idx,
          title: ch.title,
          paragraphs,
          wordCount,
          charCount,
        });
        chaptersMeta.push({
          index: idx,
          title: ch.title,
          wordCount,
          charCount,
          paraCount: paragraphs.length,
          pageCount,
        });
      });

      const book = {
        id: d.id,
        title: d.title,
        author: d.author,
        description: d.description,
        year: d.year,
        language: d.language,
        transLanguage: d.transLanguage,
        isBilingual: d.isBilingual,
        bilingualFormat: d.bilingualFormat,
        translatedRatio: 100,
        totalWords,
        totalChars,
        totalPages,
        chapterCount: chapters.length,
        chaptersMeta,
        coverAssetId: null,
        isDemo: true,
        createdAt: baseTs - dIdx * 1000,
        lastOpenedAt: 0,
      };
      await saveFullBook({ book, chapters, assets: [] });
    }
    localStorage.setItem(DEMO_SEEDED_KEY, '1');
  } catch (err) {
    console.warn('Demo seeding skipped:', err);
  }
}

function calcBookPct(book, prog) {
  if (!prog || !book.totalChars) return 0;
  let done = 0;
  const chProg = prog.chapterProgress || {};
  for (const cm of book.chaptersMeta || []) {
    if (prog.completedChapters && prog.completedChapters[cm.index]) {
      done += cm.charCount;
    } else if (chProg[cm.index]) {
      done += Math.min(cm.charCount, chProg[cm.index].doneChars || 0);
    }
  }
  return Math.min(100, Math.round((done / Math.max(1, book.totalChars)) * 100));
}

function renderCoverHtml(book, coverUrl) {
  if (coverUrl) {
    return `<img src="${coverUrl}" alt="${escapeHtml(book.title)}" loading="lazy" />`;
  }
  const langTag = book.isBilingual
    ? `${langLabel(book.language)} ↔ ${langLabel(book.transLanguage)}`
    : langLabel(book.language);
  return `
    <div class="book-cover-gen" style="background:${coverGradient(book.title)}">
      <div class="book-cover-gen-lang">${escapeHtml(langTag)}</div>
      <div class="book-cover-gen-title">${escapeHtml(book.title)}</div>
      <div class="book-cover-gen-author">${escapeHtml(book.author)}</div>
    </div>
  `;
}

export async function renderBooksView(root) {
  await ensureDemoBooksSeeded();
  const [books, progressMap] = await Promise.all([getAllBooks(), getAllProgress()]);

  // Resolve cover object URLs
  const coverUrls = new Map();
  await Promise.all(
    books.map(async (b) => {
      if (b.coverAssetId) {
        const u = await getAssetUrl(b.coverAssetId);
        if (u) coverUrls.set(b.id, u);
      }
    }),
  );

  // Pick most recently practiced book for Resume Banner
  let resumeBook = null;
  let resumeProg = null;
  let latestTs = 0;
  for (const b of books) {
    const p = progressMap.get(b.id);
    if (p && (p.updatedAt || 0) > latestTs) {
      latestTs = p.updatedAt;
      resumeBook = b;
      resumeProg = p;
    }
  }

  let activeFilter = 'all';
  let searchQuery = '';

  const render = () => {
    const filtered = books.filter((b) => {
      if (activeFilter === 'bilingual' && !b.isBilingual) return false;
      if (activeFilter === 'en' && b.language !== 'en') return false;
      if (activeFilter === 'ja' && b.language !== 'ja') return false;
      if (activeFilter === 'user' && b.isDemo) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        if (!(b.title || '').toLowerCase().includes(q) && !(b.author || '').toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });

    const resumeHtml = resumeBook
      ? (() => {
          const pct = calcBookPct(resumeBook, resumeProg);
          const chMeta = (resumeBook.chaptersMeta || [])[resumeProg.chapterIndex || 0];
          const chTitle = chMeta ? chMeta.title : `Chapter ${(resumeProg.chapterIndex || 0) + 1}`;
          const pageNo = (resumeProg.pageIndex || 0) + 1;
          const cov = coverUrls.get(resumeBook.id);
          return `
            <section class="resume-banner">
              <div class="resume-left">
                ${
                  cov
                    ? `<img class="resume-thumb" src="${cov}" alt="" />`
                    : `<div class="resume-thumb" style="background:${coverGradient(resumeBook.title)};display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;font-size:13px;">${escapeHtml(langLabel(resumeBook.language))}</div>`
                }
                <div class="resume-info">
                  <div class="resume-kicker">继续上次进度 · ${pct}%</div>
                  <div class="resume-title">${escapeHtml(resumeBook.title)}</div>
                  <div class="resume-meta">${escapeHtml(chTitle)} · 第 ${pageNo} 页</div>
                </div>
              </div>
              <div style="display:flex;gap:10px;flex-shrink:0;">
                <a class="btn btn-primary" href="#/practice/${encodeURIComponent(resumeBook.id)}/${resumeProg.chapterIndex || 0}/${resumeProg.pageIndex || 0}">继续打字 →</a>
                <a class="btn" href="#/book/${encodeURIComponent(resumeBook.id)}">书籍详情</a>
              </div>
            </section>
          `;
        })()
      : '';

    const cardsHtml = filtered.length
      ? filtered
          .map((b) => {
            const prog = progressMap.get(b.id);
            const pct = calcBookPct(b, prog);
            const cov = coverUrls.get(b.id);
            const langBadge = b.isBilingual
              ? `<span class="badge badge-accent">${escapeHtml(langLabel(b.language))} ↔ ${escapeHtml(langLabel(b.transLanguage))}</span>`
              : `<span class="badge badge-blue">${escapeHtml(langLabel(b.language))}</span>`;
            return `
              <article class="book-card" data-book-id="${escapeHtml(b.id)}" tabindex="0">
                <div class="book-cover-stage">
                  <div class="book-3d">${renderCoverHtml(b, cov)}</div>
                </div>
                <h3 class="book-card-title" title="${escapeHtml(b.title)}">${escapeHtml(b.title)}</h3>
                <div class="book-card-author">${escapeHtml(b.author || 'Unknown')}</div>
                <div class="book-card-badges">
                  ${langBadge}
                  ${b.isDemo ? '<span class="badge">内置示例</span>' : ''}
                  <span class="badge">${b.chapterCount} 章</span>
                </div>
                <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
                <div class="book-card-foot">
                  <span>${pct > 0 ? `${pct}% 已完成` : '未开始'}</span>
                  <span>${estimateTypingTime(b.totalWords)}</span>
                </div>
              </article>
            `;
          })
          .join('')
      : `
        <div class="empty-state" style="grid-column:1/-1;">
          <h3>书架里还没有匹配的书籍</h3>
          <p>拖入任意单语或 Bilingual EPUB Studio 合成的双语 EPUB 即可立即开始练习。</p>
          <a href="#/upload" class="btn btn-primary" style="margin-top:10px;">导入 EPUB / 文本</a>
        </div>
      `;

    root.innerHTML = `
      <div class="container">
        <div class="page-header">
          <div>
            <h1 class="page-title">我的书架</h1>
            <p class="page-subtitle">纯本地运行 · 原生剥离双语轻小说译文为可切换字幕 · 自动分页护眼练习</p>
          </div>
          <a href="#/upload" class="btn btn-primary">+ 导入 EPUB / 文本</a>
        </div>

        ${resumeHtml}

        <div class="filter-bar">
          <div class="filter-pills" id="shelf-filters">
            <button type="button" class="pill ${activeFilter === 'all' ? 'active' : ''}" data-f="all">全部 (${books.length})</button>
            <button type="button" class="pill ${activeFilter === 'bilingual' ? 'active' : ''}" data-f="bilingual">双语对照</button>
            <button type="button" class="pill ${activeFilter === 'en' ? 'active' : ''}" data-f="en">英语</button>
            <button type="button" class="pill ${activeFilter === 'ja' ? 'active' : ''}" data-f="ja">日语</button>
            <button type="button" class="pill ${activeFilter === 'user' ? 'active' : ''}" data-f="user">我的导入</button>
          </div>
          <div style="width:min(240px,100%);">
            <input type="search" class="input" id="shelf-search" placeholder="搜索书名或作者…" value="${escapeHtml(searchQuery)}" />
          </div>
        </div>

        <section class="books-grid">${cardsHtml}</section>
      </div>
    `;

    root.querySelectorAll('#shelf-filters .pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeFilter = btn.dataset.f;
        render();
      });
    });

    const searchEl = root.querySelector('#shelf-search');
    if (searchEl) {
      searchEl.addEventListener('input', (e) => {
        searchQuery = e.target.value;
        render();
        const nextInput = root.querySelector('#shelf-search');
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(searchQuery.length, searchQuery.length);
        }
      });
    }

    root.querySelectorAll('.book-card').forEach((card) => {
      const go = () => { location.hash = `#/book/${encodeURIComponent(card.dataset.bookId)}`; };
      card.addEventListener('click', go);
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    });
  };

  render();
}
