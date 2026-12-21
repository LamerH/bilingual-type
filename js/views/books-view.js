/**
 * Bookshelf View (Home / Books) + Demo Seeding + Folder Re-Auth Banner + Ghost Book 1-Click Re-link.
 */

import {
  deleteCatalogEntry,
  getAllBooks,
  getAllCatalog,
  getAllProgress,
  getAssetUrl,
  saveFullBook,
} from '../db.js';
import { parseEpubFile } from '../epub/parser.js';
import { mirrorAllToFolder, reauthorizeMirrorFolder } from '../sync/folder-mirror.js';
import { store } from '../store.js';
import {
  countWords,
  coverGradient,
  escapeHtml,
  estimateTypingTime,
  langLabel,
  paginateParagraphs,
  showToast,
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
        fingerprint: d.id,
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

function calcBookProgress(book, prog) {
  if (!prog || !book.totalChars) return { doneChars: 0, rawPct: 0, pctInt: 0, barPct: 0, label: '未开始' };
  let done = 0;
  const chProg = prog.chapterProgress || {};
  if (book.chaptersMeta?.length) {
    for (const cm of book.chaptersMeta) {
      if (prog.completedChapters && prog.completedChapters[cm.index]) {
        done += cm.charCount;
      } else if (chProg[cm.index]) {
        done += Math.min(cm.charCount, chProg[cm.index].doneChars || 0);
      }
    }
  } else {
    for (const cp of Object.values(chProg)) {
      done += cp?.doneChars || 0;
    }
  }
  const hasAny = done > 0 || (prog.chapterIndex || 0) > 0 || (prog.pageIndex || 0) > 0 || (prog.charIndex || 0) > 0;
  const rawPct = Math.min(100, (done / Math.max(1, book.totalChars)) * 100);
  const pctInt = Math.min(100, Math.round(rawPct));
  let label = '未开始';
  let barPct = 0;
  if (hasAny) {
    if (rawPct >= 1) {
      label = `${pctInt}% 已完成`;
      barPct = pctInt;
    } else if (rawPct >= 0.1) {
      label = `${rawPct.toFixed(1)}% 进行中`;
      barPct = 2;
    } else {
      label = '<0.1% 进行中';
      barPct = 2;
    }
  }
  return { doneChars: done, rawPct, pctInt, barPct, label };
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
  const [books, progressMap, catalog] = await Promise.all([
    getAllBooks(),
    getAllProgress(),
    getAllCatalog(),
  ]);

  const localIds = new Set(books.map((b) => b.id));
  const ghostBooks = catalog.filter((c) => c.bookId && !localIds.has(c.bookId) && !c.isDemo);

  const coverUrls = new Map();
  await Promise.all(
    books.map(async (b) => {
      if (b.coverAssetId) {
        const u = await getAssetUrl(b.coverAssetId);
        if (u) coverUrls.set(b.id, u);
      }
    }),
  );

  // Pick most recently practiced local book for Resume Banner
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

    // 1-Click Folder Re-Authorization Banner (never silently fail after browser restart!)
    const folderBannerHtml =
      store.runtime.folderStatus === 'needs-auth'
        ? `
          <div class="auth-banner">
            <div>
              <strong>📂 本地自动镜像目录「${escapeHtml(store.runtime.folderName)}」需要重新授权</strong>
              <div style="font-size:12.5px;color:var(--text-muted);margin-top:2px;">
                浏览器重启后会出于安全策略收回文件夹写入权限，点击右侧按钮一键恢复自动镜像同步。
              </div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" id="btn-banner-reauth">一键重新授权并同步</button>
          </div>
        `
        : '';

    const backupReminderHtml =
      !folderBannerHtml && store.runtime.needsBackupReminder
        ? `
          <div class="auth-banner subtle">
            <div style="font-size:13px;color:var(--text-muted);">
              💡 检测到你已积累不少进度与生词，建议开启 <strong>GitHub Gist 云同步</strong> 或绑定本地镜像目录防止清缓存丢失。
            </div>
            <a href="#/settings" class="btn btn-sm">去开启防丢保护 →</a>
          </div>
        `
        : '';

    const resumeHtml = resumeBook
      ? (() => {
          const pInfo = calcBookProgress(resumeBook, resumeProg);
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
                  <div class="resume-kicker">继续上次进度 · ${escapeHtml(pInfo.label)}</div>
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

    const cardsHtml = filtered
      .map((b) => {
        const prog = progressMap.get(b.id);
        const pInfo = calcBookProgress(b, prog);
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
            <div class="progress-bar"><div class="progress-fill" style="width:${pInfo.barPct}%"></div></div>
            <div class="book-card-foot">
              <span>${escapeHtml(pInfo.label)}</span>
              <span>${estimateTypingTime(b.totalWords)}</span>
            </div>
          </article>
        `;
      })
      .join('');

    // Ghost Books synced from cloud catalog (click to re-link local EPUB instantaneously!)
    const ghostHtml = ghostBooks.length
      ? `
        <section style="margin-top:34px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;">
            <h2 class="section-label" style="margin:0;">☁️ 云端书架记录 · 待载入本地原文件 (${ghostBooks.length})</h2>
            <span style="font-size:12px;color:var(--text-muted);">点击任意书籍选择原 .epub 文件，指纹匹配后自动续接全部进度与生词</span>
          </div>
          <div class="books-grid">
            ${ghostBooks
              .map((g) => {
                const prog = progressMap.get(g.bookId);
                const pInfo = calcBookProgress(g, prog);
                return `
                  <article class="book-card ghost-card" data-ghost-id="${escapeHtml(g.bookId)}" tabindex="0">
                    <button type="button" class="ghost-dismiss" data-dismiss-ghost="${escapeHtml(g.bookId)}" title="移除此云端记录">✕</button>
                    <div class="book-cover-stage">
                      <div class="book-3d" style="opacity:0.78;">${renderCoverHtml(g, null)}</div>
                    </div>
                    <h3 class="book-card-title" title="${escapeHtml(g.title)}">${escapeHtml(g.title)}</h3>
                    <div class="book-card-author">${escapeHtml(g.author || 'Unknown')}</div>
                    <div class="book-card-badges">
                      <span class="badge badge-warn">☁️ ${escapeHtml(pInfo.label)}</span>
                      <span class="badge">点此载入原书</span>
                    </div>
                    ${g.sourceFileName ? `<div style="font-size:11px;color:var(--text-faint);margin-bottom:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(g.sourceFileName)}">原文件：${escapeHtml(g.sourceFileName)}</div>` : ''}
                    <div class="progress-bar"><div class="progress-fill" style="width:${pInfo.barPct}%"></div></div>
                  </article>
                `;
              })
              .join('')}
          </div>
          <input type="file" id="ghost-relink-input" accept=".epub,application/epub+zip" class="hidden" />
        </section>
      `
      : '';

    root.innerHTML = `
      <div class="container">
        ${folderBannerHtml}
        ${backupReminderHtml}

        <div class="page-header">
          <div>
            <h1 class="page-title">我的书架</h1>
            <p class="page-subtitle">纯本地运行 · 内容指纹防丢 · 支持 GitHub Gist 云同步与本地目录自动镜像</p>
          </div>
          <a href="#/upload" class="btn btn-primary">+ 导入 / 批量导入</a>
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

        <section class="books-grid">
          ${
            cardsHtml ||
            `<div class="empty-state" style="grid-column:1/-1;">
              <h3>书架里还没有匹配的书籍</h3>
              <p>拖入任意单语或 Bilingual EPUB Studio 合成的双语 EPUB 即可立即开始练习。</p>
              <a href="#/upload" class="btn btn-primary" style="margin-top:10px;">导入 EPUB / 文本</a>
            </div>`
          }
        </section>

        ${ghostHtml}
      </div>
    `;

    root.querySelector('#btn-banner-reauth')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = '授权同步中…';
      try {
        await reauthorizeMirrorFolder();
        await mirrorAllToFolder(store.settings);
        showToast('本地镜像目录已恢复自动同步！', 'success');
        render();
      } catch (err) {
        showToast(err.message, 'error', 3600);
        btn.disabled = false;
        btn.textContent = '一键重新授权并同步';
      }
    });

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

    root.querySelectorAll('.book-card:not(.ghost-card)').forEach((card) => {
      const go = () => { location.hash = `#/book/${encodeURIComponent(card.dataset.bookId)}`; };
      card.addEventListener('click', go);
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    });

    // Ghost card 1-click re-link flow
    const relinkInput = root.querySelector('#ghost-relink-input');
    let targetGhostId = null;

    root.querySelectorAll('.ghost-dismiss').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await deleteCatalogEntry(btn.dataset.dismissGhost);
        window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'catalog' } }));
        renderBooksView(root);
      });
    });

    root.querySelectorAll('.ghost-card').forEach((card) => {
      card.addEventListener('click', () => {
        targetGhostId = card.dataset.ghostId;
        if (relinkInput) {
          relinkInput.value = '';
          relinkInput.click();
        }
      });
    });

    relinkInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        showToast(`正在解析并匹配《${file.name}》…`, 'info', 2000);
        const buf = await file.arrayBuffer();
        const parsed = await parseEpubFile(buf, {
          fileName: file.name,
          wordsPerPage: store.settings.wordsPerPage || 280,
        });
        await saveFullBook(parsed);
        window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'book-added', bookId: parsed.book.id } }));

        const matched = parsed.book.id === targetGhostId;
        if (matched) {
          showToast(`指纹匹配成功！已自动恢复《${parsed.book.title}》的全部进度`, 'success', 3400);
        } else {
          showToast(`已导入《${parsed.book.title}》（若与云端记录不一致，已作为新书上架）`, 'info', 3400);
        }
        location.hash = `#/book/${encodeURIComponent(parsed.book.id)}`;
      } catch (err) {
        showToast(`载入失败：${err.message}`, 'error', 4000);
      }
    });
  };

  render();
}
