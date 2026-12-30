/**
 * Bookshelf View (Home / Books) + Folders/Series Collections (unified local + cloud books)
 * + Demo Seeding + Folder Re-Auth Banner + Batch Ghost Book Re-link.
 */

import {
  getCollections,
  openCollectionEditorModal,
  openMoveBookModal,
} from '../collections.js';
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

let rememberedFolder = 'all';

export function setActiveBookshelfFolder(folderId) {
  rememberedFolder = folderId || 'all';
}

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
  if (!prog || !book.totalChars) return { doneChars: 0, hasAny: false, rawPct: 0, pctInt: 0, barPct: 0, label: '未开始' };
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
    const avgChChars = book.totalChars / Math.max(1, book.chapterCount || 1);
    const seen = new Set();
    for (const [idx, cp] of Object.entries(chProg)) {
      seen.add(String(idx));
      const cDone = cp?.doneChars || 0;
      done += prog.completedChapters && prog.completedChapters[idx] ? Math.max(cDone, avgChChars) : cDone;
    }
    if (prog.completedChapters) {
      for (const [idx, completed] of Object.entries(prog.completedChapters)) {
        if (completed && !seen.has(String(idx))) done += avgChChars;
      }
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
  return { doneChars: done, hasAny, rawPct, pctInt, barPct, label };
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
  const [books, progressMap, catalog, collections] = await Promise.all([
    getAllBooks(),
    getAllProgress(),
    getAllCatalog(),
    getCollections(),
  ]);

  const booksById = new Map(books.map((b) => [b.id, b]));
  const localIds = new Set(books.map((b) => b.id));

  // Normalize cloud-only (ghost) books so they participate natively in folders, counts, search & editing
  const ghostBooks = catalog
    .filter((c) => c.bookId && !localIds.has(c.bookId) && !c.isDemo)
    .map((c) => ({ ...c, id: c.bookId, isGhost: true }));

  const ghostById = new Map(ghostBooks.map((g) => [g.id, g]));
  const anyBookById = new Map([...ghostById, ...booksById]); // local overrides ghost
  const allManageableBooks = [...books, ...ghostBooks];

  // Map bookId -> collection (covers BOTH local books AND cloud-only ghost books!)
  const bookToCol = new Map();
  for (const col of collections) {
    for (const bid of col.bookIds || []) {
      bookToCol.set(bid, col);
    }
  }

  let activeFolder = rememberedFolder;
  if (activeFolder !== 'all' && activeFolder !== 'uncategorized' && !collections.some((c) => c.id === activeFolder)) {
    activeFolder = 'all';
    rememberedFolder = 'all';
  }

  const coverUrls = new Map();
  await Promise.all(
    books.map(async (b) => {
      if (b.coverAssetId) {
        const u = await getAssetUrl(b.coverAssetId);
        if (u) coverUrls.set(b.id, u);
      }
    }),
  );

  // Most recently practiced local book for Resume Banner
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

  const renderLocalBookCardHtml = (b) => {
    const prog = progressMap.get(b.id);
    const pInfo = calcBookProgress(b, prog);
    const cov = coverUrls.get(b.id);
    const col = bookToCol.get(b.id);
    const langBadge = b.isBilingual
      ? `<span class="badge badge-accent">${escapeHtml(langLabel(b.language))} ↔ ${escapeHtml(langLabel(b.transLanguage))}</span>`
      : `<span class="badge badge-blue">${escapeHtml(langLabel(b.language))}</span>`;
    return `
      <article class="book-card" data-book-id="${escapeHtml(b.id)}" tabindex="0">
        <button type="button" class="card-folder-btn" data-move-book="${escapeHtml(b.id)}" title="${col ? `所属合集：${escapeHtml(col.name)}（点击调整）` : '移入文件夹 / 合集'}">📁</button>
        <div class="book-cover-stage">
          <div class="book-3d">${renderCoverHtml(b, cov)}</div>
        </div>
        <h3 class="book-card-title" title="${escapeHtml(b.title)}">${escapeHtml(b.title)}</h3>
        <div class="book-card-author">${escapeHtml(b.author || 'Unknown')}</div>
        <div class="book-card-badges">
          ${langBadge}
          ${col && activeFolder !== col.id ? `<span class="badge"><span class="col-dot" style="background:${escapeHtml(col.color || '#2dd4bf')};"></span> ${escapeHtml(col.name)}</span>` : ''}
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
  };

  const renderGhostBookCardHtml = (g) => {
    const prog = progressMap.get(g.id);
    const pInfo = calcBookProgress(g, prog);
    const gCol = bookToCol.get(g.id);
    return `
      <article class="book-card ghost-card" data-ghost-id="${escapeHtml(g.id)}" tabindex="0">
        <button type="button" class="card-folder-btn" style="right:40px;" data-move-book="${escapeHtml(g.id)}" title="${gCol ? `所属合集：${escapeHtml(gCol.name)}（点击调整）` : '归类到文件夹'}">📁</button>
        <button type="button" class="ghost-dismiss" data-dismiss-ghost="${escapeHtml(g.id)}" title="移除此云端记录">✕</button>
        <div class="book-cover-stage">
          <div class="book-3d" style="opacity:0.78;">${renderCoverHtml(g, null)}</div>
        </div>
        <h3 class="book-card-title" title="${escapeHtml(g.title)}">${escapeHtml(g.title)}</h3>
        <div class="book-card-author">${escapeHtml(g.author || 'Unknown')}</div>
        <div class="book-card-badges">
          <span class="badge badge-warn">☁️ ${escapeHtml(pInfo.label)}</span>
          ${gCol && activeFolder !== gCol.id ? `<span class="badge"><span class="col-dot" style="background:${escapeHtml(gCol.color || '#2dd4bf')};"></span> ${escapeHtml(gCol.name)}</span>` : ''}
          <span class="badge">点此载入原书</span>
        </div>
        ${g.sourceFileName ? `<div style="font-size:11px;color:var(--text-faint);margin-bottom:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(g.sourceFileName)}">原文件：${escapeHtml(g.sourceFileName)}</div>` : ''}
        <div class="progress-bar"><div class="progress-fill" style="width:${pInfo.barPct}%"></div></div>
      </article>
    `;
  };

  const renderFolderCardHtml = (col) => {
    const memberItems = (col.bookIds || []).map((id) => anyBookById.get(id)).filter(Boolean);
    const localCnt = memberItems.filter((b) => !b.isGhost).length;
    const ghostCnt = memberItems.length - localCnt;
    const totalWords = memberItems.reduce((s, b) => s + (b.totalWords || 0), 0);
    const totalChars = memberItems.reduce((s, b) => s + (b.totalChars || 0), 0);
    let doneChars = 0;
    let hasAnyProgress = false;
    for (const b of memberItems) {
      const info = calcBookProgress(b, progressMap.get(b.id));
      doneChars += info.doneChars;
      if (info.hasAny) hasAnyProgress = true;
    }
    const rawPct = totalChars ? (doneChars / totalChars) * 100 : 0;
    const label = !hasAnyProgress
      ? '未开始'
      : rawPct >= 1
        ? `${Math.round(rawPct)}% 已完成`
        : `${rawPct < 0.1 ? '<0.1' : rawPct.toFixed(1)}% 进行中`;
    const barPct = !hasAnyProgress ? 0 : Math.max(2, Math.round(rawPct));

    // Prefer local covers first in stack preview, then cloud typographic covers
    const sortedForPreview = [
      ...memberItems.filter((b) => !b.isGhost),
      ...memberItems.filter((b) => b.isGhost),
    ].slice(0, 3);

    const stackHtml = sortedForPreview.length
      ? sortedForPreview
          .map((b, i) => `<div class="folder-stack-item s${i}" style="${b.isGhost ? 'opacity:0.78;' : ''}">${renderCoverHtml(b, b.isGhost ? null : coverUrls.get(b.id))}</div>`)
          .join('')
      : `<div class="folder-empty-cover"><span style="font-size:26px;">📁</span><span>空合集</span></div>`;

    const subText = ghostCnt > 0 && localCnt === 0
      ? `系列合集 · ${ghostCnt} 本云端待载入`
      : ghostCnt > 0
        ? `系列合集 · ${localCnt} 本地 / ${ghostCnt} 云端`
        : `系列合集 · 共 ${memberItems.length} 本书`;

    return `
      <article class="book-card folder-card" data-open-folder="${escapeHtml(col.id)}" style="border-top-color:${escapeHtml(col.color || '#2dd4bf')};" tabindex="0">
        <button type="button" class="card-folder-btn" data-edit-folder="${escapeHtml(col.id)}" title="管理 / 重命名合集">⚙</button>
        <div class="folder-stack-stage">${stackHtml}</div>
        <h3 class="book-card-title" title="${escapeHtml(col.name)}">
          <span class="col-dot" style="background:${escapeHtml(col.color || '#2dd4bf')};margin-right:6px;vertical-align:middle;"></span>${escapeHtml(col.name)}
        </h3>
        <div class="book-card-author">${escapeHtml(subText)}</div>
        <div class="book-card-badges">
          <span class="badge badge-accent">📁 文件夹</span>
          ${ghostCnt > 0 ? `<span class="badge badge-warn">☁️ ${ghostCnt} 待载入</span>` : ''}
          ${totalWords ? `<span class="badge">约 ${totalWords.toLocaleString()} 词</span>` : ''}
        </div>
        <div class="progress-bar"><div class="progress-fill" style="width:${barPct}%"></div></div>
        <div class="book-card-foot">
          <span>${escapeHtml(label)}</span>
          <span>${totalWords ? estimateTypingTime(totalWords) : '点此管理'}</span>
        </div>
      </article>
    `;
  };

  const render = () => {
    const matchesFilters = (b) => {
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
    };

    const uncategorizedLocal = books.filter((b) => !bookToCol.has(b.id));
    const uncategorizedGhost = ghostBooks.filter((g) => !bookToCol.has(g.id));
    const totalUncatCount = uncategorizedLocal.length + uncategorizedGhost.length;
    const totalAllCount = books.length + ghostBooks.length;

    const currentCol = collections.find((c) => c.id === activeFolder) || null;
    const isGroupedRoot = activeFolder === 'all' && collections.length > 0 && activeFilter === 'all' && !searchQuery;

    let gridHtml = '';
    let currentColGhostCount = 0;

    if (isGroupedRoot) {
      const folderCards = collections.map(renderFolderCardHtml).join('');
      const rootBookCards = uncategorizedLocal.map(renderLocalBookCardHtml).join('');
      gridHtml = folderCards + rootBookCards;
    } else if (currentCol) {
      const members = (currentCol.bookIds || [])
        .map((id) => anyBookById.get(id))
        .filter((b) => b && matchesFilters(b));
      const localMembers = members.filter((b) => !b.isGhost);
      const ghostMembers = members.filter((b) => b.isGhost);
      currentColGhostCount = ghostMembers.length;
      gridHtml =
        localMembers.map(renderLocalBookCardHtml).join('') +
        ghostMembers.map(renderGhostBookCardHtml).join('');
    } else if (activeFolder === 'uncategorized') {
      gridHtml =
        uncategorizedLocal.filter(matchesFilters).map(renderLocalBookCardHtml).join('') +
        uncategorizedGhost.filter(matchesFilters).map(renderGhostBookCardHtml).join('');
    } else {
      // Filtered/searched across entire shelf (local + cloud)
      gridHtml =
        books.filter(matchesFilters).map(renderLocalBookCardHtml).join('') +
        ghostBooks.filter(matchesFilters).map(renderGhostBookCardHtml).join('');
    }

    // Bottom cloud section: ONLY show uncategorized ghost books on grouped root (categorized ones live inside their folders!)
    const bottomGhostList = isGroupedRoot
      ? uncategorizedGhost
      : activeFolder === 'all' && collections.length === 0 && activeFilter === 'all' && !searchQuery
        ? ghostBooks
        : [];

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

    const evictionRecoveryBannerHtml =
      books.length === 0 && ghostBooks.length > 0
        ? `
          <div class="auth-banner subtle">
            <div>
              <strong>☁️ 检测到本地浏览器缓存曾被清理，云端已完整保留你的 ${ghostBooks.length} 本书记录、进度、生词与 ${collections.length} 个文件夹</strong>
              <div style="font-size:12.5px;color:var(--text-muted);margin-top:3px;">
                点击右侧「批量载入原书」一次多选你的 .epub 文件（或从本地镜像目录/.btbackup.zip 恢复），所有书会自动归回原文件夹并续接进度。建议将本站加入书签（Ctrl+D）或安装为桌面应用以降低浏览器清理缓存的概率。
              </div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;flex-shrink:0;">
              <button type="button" class="btn btn-primary btn-sm" id="btn-batch-relink-banner">📥 批量载入原书 (.epub)</button>
              <a href="#/settings" class="btn btn-sm">📂 从目录/ZIP 恢复</a>
            </div>
          </div>
        `
        : '';

    const backupReminderHtml =
      !folderBannerHtml && !evictionRecoveryBannerHtml && store.runtime.needsBackupReminder
        ? `
          <div class="auth-banner subtle">
            <div style="font-size:13px;color:var(--text-muted);">
              💡 检测到你已积累不少进度与生词，建议开启 <strong>GitHub Gist 云同步</strong> 或绑定本地镜像目录防止清缓存丢失。
            </div>
            <a href="#/settings" class="btn btn-sm">去开启防丢保护 →</a>
          </div>
        `
        : '';

    const resumeHtml = resumeBook && !currentCol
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

    const folderBarHtml = `
      <div class="folder-bar">
        <div class="folder-pills" id="folder-pills">
          <button type="button" class="pill ${activeFolder === 'all' ? 'active' : ''}" data-folder="all">
            📚 全部书架 (${totalAllCount}${ghostBooks.length && books.length ? ` · ${ghostBooks.length}云` : ''})
          </button>
          ${
            collections.length > 0
              ? `<button type="button" class="pill ${activeFolder === 'uncategorized' ? 'active' : ''}" data-folder="uncategorized">未分类 (${totalUncatCount})</button>`
              : ''
          }
          ${collections
            .map((c) => {
              const cnt = (c.bookIds || []).filter((id) => anyBookById.has(id)).length;
              return `
                <button type="button" class="pill ${activeFolder === c.id ? 'active' : ''}" data-folder="${escapeHtml(c.id)}" style="display:inline-flex;align-items:center;gap:6px;">
                  <span class="col-dot" style="background:${escapeHtml(c.color || '#2dd4bf')};"></span>
                  <span>${escapeHtml(c.name)} (${cnt})</span>
                </button>
              `;
            })
            .join('')}
        </div>
        <button type="button" class="btn btn-sm" id="btn-new-folder">+ 新建文件夹 / 合集</button>
      </div>
    `;

    const currentFolderHeaderHtml = currentCol
      ? `
        <div class="folder-header-bar">
          <div style="display:flex;align-items:center;gap:12px;">
            <button type="button" class="btn btn-ghost btn-sm" id="btn-back-all-folders">← 返回全部书架</button>
            <span style="display:inline-flex;align-items:center;gap:8px;font-size:16px;font-weight:700;color:var(--text-strong);">
              <span class="col-dot" style="width:10px;height:10px;background:${escapeHtml(currentCol.color || '#2dd4bf')};"></span>
              ${escapeHtml(currentCol.name)}
            </span>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${currentColGhostCount > 0 ? `<button type="button" class="btn btn-sm" id="btn-batch-relink-folder">📥 批量载入本合集原书 (${currentColGhostCount})</button>` : ''}
            <button type="button" class="btn btn-sm btn-primary" id="btn-manage-cur-folder">管理合集书籍 / 重命名</button>
          </div>
        </div>
      `
      : '';

    const bottomGhostHtml = bottomGhostList.length
      ? `
        <section style="margin-top:34px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;flex-wrap:wrap;">
            <div>
              <h2 class="section-label" style="margin:0;">☁️ ${collections.length ? '未分类云端书架记录' : '云端书架记录'} · 待载入本地原文件 (${bottomGhostList.length})</h2>
              <span style="font-size:12px;color:var(--text-muted);">已归类至文件夹的云端书会直接展示在对应合集内部；点右侧按钮可一次多选批量恢复</span>
            </div>
            <button type="button" class="btn btn-sm" id="btn-batch-relink-bottom">📥 批量载入本地原书 (.epub)</button>
          </div>
          <div class="books-grid">
            ${bottomGhostList.map(renderGhostBookCardHtml).join('')}
          </div>
        </section>
      `
      : '';

    root.innerHTML = `
      <div class="container">
        ${folderBannerHtml}
        ${evictionRecoveryBannerHtml}
        ${backupReminderHtml}

        <div class="page-header">
          <div>
            <h1 class="page-title">我的书架</h1>
            <p class="page-subtitle">纯本地运行 · 文件夹系列管理 · 内容指纹防丢与跨设备同步</p>
          </div>
          <a href="#/upload" class="btn btn-primary">+ 导入 / 批量导入</a>
        </div>

        ${resumeHtml}
        ${folderBarHtml}
        ${currentFolderHeaderHtml}

        <div class="filter-bar">
          <div class="filter-pills" id="shelf-filters">
            <button type="button" class="pill ${activeFilter === 'all' ? 'active' : ''}" data-f="all">全部语种</button>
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
            gridHtml ||
            `<div class="empty-state" style="grid-column:1/-1;">
              <h3>${currentCol ? `合集「${escapeHtml(currentCol.name)}」中还没有书籍` : '书架里还没有匹配的书籍'}</h3>
              <p>${currentCol ? '点击上方「管理合集书籍」即可快速勾选多本书归入此系列。' : '拖入任意单语或 Bilingual EPUB Studio 合成的双语 EPUB 即可立即开始练习。'}</p>
              ${
                currentCol
                  ? `<button type="button" class="btn btn-primary" id="btn-empty-add-col" style="margin-top:10px;">+ 选择书籍加入合集</button>`
                  : `<a href="#/upload" class="btn btn-primary" style="margin-top:10px;">导入 EPUB / 文本</a>`
              }
            </div>`
          }
        </section>

        ${bottomGhostHtml}

        <!-- Shared multi-file picker for 1-click single OR batch cloud-book re-linking -->
        <input type="file" id="ghost-relink-input" accept=".epub,application/epub+zip" multiple class="hidden" />
      </div>
    `;

    // Bind folder re-auth banner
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

    // Folder bar pills & New Folder
    root.querySelectorAll('#folder-pills .pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeFolder = btn.dataset.folder;
        rememberedFolder = activeFolder;
        render();
      });
    });

    root.querySelector('#btn-new-folder')?.addEventListener('click', () => {
      openCollectionEditorModal({
        books: allManageableBooks,
        onSaved: (created) => {
          if (created?.id) rememberedFolder = created.id;
          renderBooksView(root);
        },
      });
    });

    root.querySelector('#btn-back-all-folders')?.addEventListener('click', () => {
      activeFolder = 'all';
      rememberedFolder = 'all';
      render();
    });

    const openCurEditor = () => {
      if (!currentCol) return;
      openCollectionEditorModal({
        collection: currentCol,
        books: allManageableBooks,
        onSaved: (saved) => {
          if (!saved) rememberedFolder = 'all';
          renderBooksView(root);
        },
      });
    };
    root.querySelector('#btn-manage-cur-folder')?.addEventListener('click', openCurEditor);
    root.querySelector('#btn-empty-add-col')?.addEventListener('click', openCurEditor);

    // Folder cards click & gear edit
    root.querySelectorAll('[data-open-folder]').forEach((card) => {
      const open = () => {
        activeFolder = card.dataset.openFolder;
        rememberedFolder = activeFolder;
        render();
      };
      card.addEventListener('click', open);
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
    });

    root.querySelectorAll('[data-edit-folder]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const target = collections.find((c) => c.id === btn.dataset.editFolder);
        if (!target) return;
        openCollectionEditorModal({
          collection: target,
          books: allManageableBooks,
          onSaved: () => renderBooksView(root),
        });
      });
    });

    // Move book quick button (works on BOTH local books AND cloud ghost books!)
    root.querySelectorAll('[data-move-book]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const b = anyBookById.get(btn.dataset.moveBook);
        if (b) {
          openMoveBookModal(b, { onMoved: () => renderBooksView(root) });
        }
      });
    });

    // Language filters & search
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

    // Local book cards click
    root.querySelectorAll('.book-card[data-book-id]').forEach((card) => {
      const go = () => { location.hash = `#/book/${encodeURIComponent(card.dataset.bookId)}`; };
      card.addEventListener('click', go);
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    });

    // Ghost card single OR batch re-link flow
    const relinkInput = root.querySelector('#ghost-relink-input');
    let targetGhostId = null;

    const openRelinkPicker = (ghostId = null) => {
      targetGhostId = ghostId;
      if (relinkInput) {
        relinkInput.value = '';
        relinkInput.click();
      }
    };

    root.querySelector('#btn-batch-relink-banner')?.addEventListener('click', () => openRelinkPicker(null));
    root.querySelector('#btn-batch-relink-folder')?.addEventListener('click', () => openRelinkPicker(null));
    root.querySelector('#btn-batch-relink-bottom')?.addEventListener('click', () => openRelinkPicker(null));

    root.querySelectorAll('.ghost-dismiss').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await deleteCatalogEntry(btn.dataset.dismissGhost);
        window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'catalog' } }));
        renderBooksView(root);
      });
    });

    root.querySelectorAll('.ghost-card').forEach((card) => {
      card.addEventListener('click', () => openRelinkPicker(card.dataset.ghostId));
    });

    relinkInput?.addEventListener('change', async (e) => {
      const files = [...(e.target.files || [])];
      if (!files.length) return;
      const wpp = store.settings.wordsPerPage || 280;

      if (files.length === 1) {
        const file = files[0];
        try {
          showToast(`正在解析并匹配《${file.name}》…`, 'info', 2000);
          const buf = await file.arrayBuffer();
          const parsed = await parseEpubFile(buf, { fileName: file.name, wordsPerPage: wpp });
          await saveFullBook(parsed);
          window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'book-added', bookId: parsed.book.id } }));

          const matched = targetGhostId ? parsed.book.id === targetGhostId : ghostById.has(parsed.book.id);
          if (matched) {
            showToast(`指纹匹配成功！已自动恢复《${parsed.book.title}》的进度与原文件夹归属`, 'success', 3400);
          } else {
            showToast(`已导入《${parsed.book.title}》`, 'info', 3000);
          }
          location.hash = `#/book/${encodeURIComponent(parsed.book.id)}`;
        } catch (err) {
          showToast(`载入失败：${err.message}`, 'error', 4000);
        }
        return;
      }

      // Batch re-link multiple EPUBs sequentially!
      let ok = 0;
      let matchedCnt = 0;
      let fail = 0;
      showToast(`开始批量恢复 ${files.length} 本本地原书，请稍候…`, 'info', 2600);
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
          const buf = await file.arrayBuffer();
          const parsed = await parseEpubFile(buf, { fileName: file.name, wordsPerPage: wpp });
          if (ghostById.has(parsed.book.id)) matchedCnt++;
          await saveFullBook(parsed);
          window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'book-added', bookId: parsed.book.id } }));
          ok++;
        } catch (err) {
          console.warn(`Batch relink failed for ${file.name}:`, err);
          fail++;
        }
      }
      showToast(
        `批量载入完成：成功 ${ok} 本（其中 ${matchedCnt} 本自动续接云端进度与文件夹）${fail ? `，失败 ${fail} 本` : ''}`,
        fail && !ok ? 'error' : 'success',
        4500,
      );
      renderBooksView(root);
    });
  };

  render();
}
