/**
 * Book Detail & Chapters View (inspired by Entertrained Screenshot 1).
 */

import { getBookCollection, openMoveBookModal } from '../collections.js';
import { deleteBook, getAssetUrl, getBook, getBookChapters, getProgress, saveProgress } from '../db.js';
import { store } from '../store.js';
import {
  coverGradient,
  escapeHtml,
  estimateTypingTime,
  formatLabel,
  langLabel,
  paginateParagraphs,
  showToast,
} from '../utils.js';

function cleanDescription(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (!/[<>]|&[a-z#0-9]+;/i.test(s)) return s;
  try {
    const withBreaks = s.replace(/<\s*br\s*\/?>/gi, '\n').replace(/<\/\s*(p|div)\s*>/gi, '\n');
    const doc = new DOMParser().parseFromString(withBreaks, 'text/html');
    return (doc.body?.textContent || '').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
  } catch {
    return s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
}

export async function renderDetailView(root, bookId) {
  const book = await getBook(bookId);
  if (!book) {
    root.innerHTML = `
      <div class="container">
        <div class="empty-state">
          <h3>找不到这本书</h3>
          <p>书籍可能已被删除。</p>
          <a href="#/books" class="btn btn-primary">返回书架</a>
        </div>
      </div>
    `;
    return;
  }

  const [chapters, prog, coverUrl, bookCol] = await Promise.all([
    getBookChapters(bookId),
    getProgress(bookId),
    book.coverAssetId ? getAssetUrl(book.coverAssetId) : Promise.resolve(null),
    getBookCollection(bookId),
  ]);

  const wpp = store.settings.wordsPerPage || 280;
  const chapterRowsData = chapters.map((ch) => {
    const pages = paginateParagraphs(ch.paragraphs, wpp);
    const pageCount = Math.max(1, pages.length);
    const cp = prog?.chapterProgress?.[ch.index];
    const isCompleted = !!prog?.completedChapters?.[ch.index];
    const doneChars = isCompleted ? ch.charCount : Math.min(ch.charCount, cp?.doneChars || 0);
    const rawPct = ch.charCount ? (doneChars / ch.charCount) * 100 : 0;
    const pct = Math.round(rawPct);
    const pctLabel = doneChars > 0 && rawPct < 1 ? '<1%' : `${pct}%`;
    const barPct = doneChars > 0 && rawPct < 2 ? 2 : pct;
    let lastPageIndex = cp?.pageIndex || 0;
    if (cp && cp.chapterParaIndex != null && !cp.pageCompleted) {
      const found = pages.findIndex((pg) => cp.chapterParaIndex >= pg.startPara && cp.chapterParaIndex <= pg.endPara);
      if (found >= 0) lastPageIndex = found;
    }
    return {
      ch,
      pageCount,
      pct,
      pctLabel,
      barPct,
      isCompleted,
      lastPageIndex,
    };
  });

  const totalPages = chapterRowsData.reduce((s, r) => s + r.pageCount, 0);
  const startChIdx = prog ? (prog.chapterIndex || 0) : 0;
  const startPageIdx = chapterRowsData[startChIdx]?.lastPageIndex ?? (prog ? (prog.pageIndex || 0) : 0);
  const hasStarted = !!prog;

  const coverHtml = coverUrl
    ? `<img src="${coverUrl}" alt="${escapeHtml(book.title)}" />`
    : `
      <div class="book-cover-gen" style="background:${coverGradient(book.title)}">
        <div class="book-cover-gen-lang">${escapeHtml(langLabel(book.language))}${book.isBilingual ? ' ↔ ' + escapeHtml(langLabel(book.transLanguage)) : ''}</div>
        <div class="book-cover-gen-title" style="font-size:20px;">${escapeHtml(book.title)}</div>
        <div class="book-cover-gen-author">${escapeHtml(book.author)}</div>
      </div>
    `;

  const chapterListHtml = chapterRowsData
    .map((r) => {
      const isCur = prog && prog.chapterIndex === r.ch.index;
      return `
        <div class="chapter-row ${isCur ? 'current' : ''}" data-ch="${r.ch.index}" data-page="${r.lastPageIndex}" tabindex="0">
          <div>
            <div class="chapter-title">${escapeHtml(r.ch.title)}</div>
            <div class="chapter-sub">${r.ch.paragraphs.length} 段 · 约 ${r.ch.wordCount} 词${r.isCompleted ? ' · ✓ 已完成' : ''}</div>
          </div>
          <div class="chapter-right">
            <div class="chapter-pages">${r.pageCount} pages</div>
            <div class="chapter-mini-bar">
              <div class="progress-bar"><div class="progress-fill" style="width:${r.barPct}%"></div></div>
            </div>
            <div class="chapter-pct">${r.pctLabel}</div>
          </div>
        </div>
      `;
    })
    .join('');

  root.innerHTML = `
    <div class="container">
      <div style="margin-bottom:18px;">
        <a href="#/books" class="btn btn-ghost btn-sm">← 返回书架</a>
      </div>

      <section class="detail-hero">
        <div class="detail-cover-wrap">
          <div class="book-3d">${coverHtml}</div>
        </div>

        <div>
          <div class="detail-top-row">
            <div>
              <h1 class="detail-title">${escapeHtml(book.title)}</h1>
              <div class="detail-author">by ${escapeHtml(book.author || 'Unknown Author')}</div>
            </div>
            <div class="detail-actions">
              <a class="btn btn-primary btn-lg" href="#/practice/${encodeURIComponent(book.id)}/${startChIdx}/${startPageIdx}">
                ${hasStarted ? 'CONTINUE' : 'START'}
              </a>
              <a class="btn" href="#/practice/${encodeURIComponent(book.id)}/${startChIdx}/${startPageIdx}?mode=reading">阅读模式</a>
            </div>
          </div>

          <div class="detail-badges">
            ${
              bookCol
                ? `<span class="badge"><span class="col-dot" style="background:${escapeHtml(bookCol.color || '#2dd4bf')};"></span> ${escapeHtml(bookCol.name)}</span>`
                : ''
            }
            ${
              book.isBilingual
                ? `<span class="badge badge-accent">${escapeHtml(langLabel(book.language))} ↔ ${escapeHtml(langLabel(book.transLanguage))} · ${escapeHtml(formatLabel(book.bilingualFormat))}</span>`
                : `<span class="badge badge-blue">${escapeHtml(langLabel(book.language))} 单语</span>`
            }
            <span class="badge">${totalPages} pages (${wpp}词/页)</span>
            <span class="badge">约 ${book.totalWords.toLocaleString()} 词</span>
            ${book.year ? `<span class="badge">Year: ${escapeHtml(book.year)}</span>` : ''}
            <span class="badge">${estimateTypingTime(book.totalWords)}</span>
            ${book.isBilingual && book.translatedRatio ? `<span class="badge badge-success">译文覆盖 ${book.translatedRatio}%</span>` : ''}
          </div>

          <p class="detail-desc" style="white-space:pre-line;">${escapeHtml(cleanDescription(book.description) || '点击 START 或下方任意章节，即可进入专注打字与双语对照阅读工作台。')}</p>

          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm" id="btn-move-book">📁 ${bookCol ? `合集：${escapeHtml(bookCol.name)}` : '归类到文件夹'}</button>
            ${hasStarted ? `<button type="button" class="btn btn-sm" id="btn-reset-progress">重置本书进度</button>` : ''}
            <button type="button" class="btn btn-sm btn-danger" id="btn-delete-book">从书架移除</button>
          </div>
        </div>
      </section>

      <h2 class="section-label">CHAPTERS (${chapters.length})</h2>
      <div class="chapter-list">${chapterListHtml}</div>
    </div>
  `;

  root.querySelectorAll('.chapter-row').forEach((row) => {
    const go = () => {
      const chIdx = Number(row.dataset.ch);
      const pgIdx = Number(row.dataset.page || 0);
      location.hash = `#/practice/${encodeURIComponent(book.id)}/${chIdx}/${pgIdx}`;
    };
    row.addEventListener('click', go);
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });

  root.querySelector('#btn-move-book')?.addEventListener('click', () => {
    openMoveBookModal(book, { onMoved: () => renderDetailView(root, bookId) });
  });

  root.querySelector('#btn-reset-progress')?.addEventListener('click', async () => {
    if (!confirm('确定要重置本书的打字进度吗？（生词本和历史统计不会删除）')) return;
    await saveProgress({
      bookId: book.id,
      chapterIndex: 0,
      pageIndex: 0,
      chapterParaIndex: 0,
      paraIndex: 0,
      charIndex: 0,
      completedChapters: {},
      chapterProgress: {},
    });
    window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'progress', bookId: book.id } }));
    showToast('已重置本书进度', 'info');
    renderDetailView(root, bookId);
  });

  root.querySelector('#btn-delete-book')?.addEventListener('click', async () => {
    if (!confirm(`确定要从本地书架删除《${book.title}》吗？`)) return;
    await deleteBook(book.id);
    window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'book-deleted', bookId: book.id } }));
    showToast('已删除书籍', 'info');
    location.hash = '#/books';
  });
}
