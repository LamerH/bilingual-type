/**
 * Upload & Paste Import View (supports single interactive preview & multi-file batch import).
 * Native zero-server parsing for single-language EPUBs, bilingual-epub-studio outputs
 * (parallel / details / popup / swap), plain TXT files, and clipboard text.
 */

import { assignBooksToCollection, getCollections } from '../collections.js';
import { getProgress, saveFullBook } from '../db.js';
import { parseEpubFile, parsePlainTextBook } from '../epub/parser.js';
import { store } from '../store.js';
import { escapeHtml, formatLabel, langLabel, showToast } from '../utils.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

export async function renderUploadView(root) {
  let pendingParsed = null;
  let isBatchRunning = false;
  const collections = await getCollections();
  let targetFolderId = '';

  root.innerHTML = `
    <div class="container">
      <div class="page-header">
        <div>
          <h1 class="page-title">导入书籍与练习文本</h1>
          <p class="page-subtitle">支持单本预览导入与多文件批量导入 · 全部文件仅在浏览器本地解析，绝不上传服务器</p>
        </div>
      </div>

      <div class="upload-grid">
        <!-- Left: File Dropzone -->
        <div>
          ${
            collections.length
              ? `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;padding:10px 14px;border-radius:var(--radius-md);background:var(--bg-elevated);border:1px solid var(--border);">
                  <label for="upload-target-folder" style="font-size:13px;color:var(--text-muted);white-space:nowrap;">📁 导入后自动归入合集</label>
                  <select class="select" id="upload-target-folder" style="max-width:240px;padding:6px 10px;">
                    <option value="">不分类（放书架根目录）</option>
                    ${collections.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('')}
                  </select>
                </div>
              `
              : ''
          }
          <div class="dropzone" id="epub-dropzone">
            <input type="file" id="epub-file-input" accept=".epub,.txt,application/epub+zip,text/plain" multiple />
            <div class="dropzone-icon">
              <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8">
                <path d="M12 16V5m0 0-4.5 4.5M12 5l4.5 4.5M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>
              </svg>
            </div>
            <h3>拖入或选择 .epub / .txt 文件（支持批量多选）</h3>
            <p>单本导入可预览剥离效果；一次选择或拖入 <strong>2 个及以上文件</strong> 将自动启动顺序批量导入队列</p>
            <div id="parse-progress" class="hidden" style="margin-top:16px;">
              <div class="progress-bar"><div class="progress-fill" id="parse-fill" style="width:0%"></div></div>
              <div id="parse-msg" style="font-size:12.5px;color:var(--accent);margin-top:6px;">准备解析…</div>
            </div>
          </div>

          <div id="import-preview-slot"></div>

          <div class="studio-callout">
            <div>
              <strong style="color:var(--text-strong);">还没有双语 EPUB？</strong>
              <div style="color:var(--text-muted);margin-top:2px;">使用配套开源工具 Bilingual EPUB Studio，纯本地将原文与译文 EPUB 精准对齐合成。</div>
            </div>
            <a class="btn btn-sm" href="https://lamerh.github.io/bilingual-epub-studio/" target="_blank" rel="noopener noreferrer">前往合成 →</a>
          </div>
        </div>

        <!-- Right: Paste Custom Text -->
        <div class="card">
          <h3 style="margin:0 0 6px;color:var(--text-strong);font-size:16.5px;">快速粘贴文章 / 双语段落</h3>
          <p style="margin:0 0 14px;font-size:13px;color:var(--text-muted);">适合临时练习外刊段落、演讲稿、英语范文或自定义双语句对。</p>

          <div style="display:flex;flex-direction:column;gap:12px;">
            <div>
              <label style="display:block;font-size:12.5px;color:var(--text-muted);margin-bottom:5px;">标题</label>
              <input type="text" class="input" id="paste-title" placeholder="例如：The Economist — Weekly Reading" />
            </div>
            <div>
              <label style="display:block;font-size:12.5px;color:var(--text-muted);margin-bottom:5px;">正文内容</label>
              <textarea class="textarea" id="paste-body" rows="8" placeholder="粘贴英文或其他外语文本…&#10;&#10;勾选下方「双语交替行」时，按「一行原文 + 一行译文」粘贴即可自动生成对照字幕。"></textarea>
            </div>
            <label style="display:flex;align-items:center;gap:9px;font-size:13px;cursor:pointer;">
              <input type="checkbox" id="paste-bilingual" />
              <span>启用双语交替行模式（第 1 行原文，第 2 行译文，以此类推）</span>
            </label>
            <button type="button" class="btn btn-primary" id="btn-create-paste">创建并开始练习</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const dz = root.querySelector('#epub-dropzone');
  const fileInput = root.querySelector('#epub-file-input');
  const progressBox = root.querySelector('#parse-progress');
  const progressFill = root.querySelector('#parse-fill');
  const progressMsg = root.querySelector('#parse-msg');
  const previewSlot = root.querySelector('#import-preview-slot');
  root.querySelector('#upload-target-folder')?.addEventListener('change', (e) => {
    targetFolderId = e.target.value || '';
  });

  const setProgress = (pct, msg) => {
    progressBox.classList.remove('hidden');
    progressFill.style.width = `${pct}%`;
    progressMsg.textContent = msg;
  };

  const renderPreview = async (parsed) => {
    const { book, diagnostics } = parsed;
    const existingProg = await getProgress(book.id);
    const sampleHtml = (diagnostics.samplePairs || [])
      .map(
        (sp) => `
          <div class="preview-pair">
            <div>${sp.rubyHtml ? sp.rubyHtml : escapeHtml(sp.text.slice(0, 180))}${sp.text.length > 180 ? '…' : ''}</div>
            ${sp.translation ? `<div class="preview-pair-trans">${escapeHtml(sp.translation.slice(0, 150))}${sp.translation.length > 150 ? '…' : ''}</div>` : ''}
          </div>
        `,
      )
      .join('');

    previewSlot.innerHTML = `
      <div class="import-preview">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="font-size:11.5px;color:var(--accent);font-weight:700;letter-spacing:0.1em;">解析预览 · 已就绪</div>
            <h3 style="margin:3px 0 4px;color:var(--text-strong);font-size:17px;">${escapeHtml(book.title)}</h3>
            <div style="font-size:12.5px;color:var(--text-muted);">作者：${escapeHtml(book.author)}</div>
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn btn-primary" id="btn-confirm-import">上架并开始练习 →</button>
            <button type="button" class="btn" id="btn-confirm-detail">仅存入书架</button>
          </div>
        </div>

        <div class="detail-badges" style="margin:12px 0 10px;">
          <span class="badge badge-accent">${escapeHtml(formatLabel(book.bilingualFormat))}</span>
          <span class="badge badge-blue">${escapeHtml(langLabel(book.language))}${book.isBilingual ? ' ↔ ' + escapeHtml(langLabel(book.transLanguage)) : ''}</span>
          <span class="badge">${book.chapterCount} 章 / ${book.totalPages} 页</span>
          <span class="badge">约 ${book.totalWords.toLocaleString()} 词</span>
          ${book.isBilingual ? `<span class="badge badge-success">已剥离 ${diagnostics.translatedParaCount} 条对照译文</span>` : ''}
          ${diagnostics.imageAssetsCount ? `<span class="badge">含 ${diagnostics.imageAssetsCount} 张图片</span>` : ''}
          ${existingProg ? `<span class="badge badge-warn">✨ 自动匹配到已有进度 · 第 ${(existingProg.chapterIndex || 0) + 1} 章</span>` : ''}
        </div>

        ${sampleHtml ? `<div style="font-size:12px;color:var(--text-muted);margin-top:8px;">首章抽取预览（已自动清洗角标与注音干扰）：</div>${sampleHtml}` : ''}
      </div>
    `;

    const doSave = async (goPractice) => {
      try {
        await saveFullBook(parsed);
        if (targetFolderId) await assignBooksToCollection(book.id, targetFolderId);
        window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'book-added', bookId: book.id } }));
        showToast(`《${book.title}》已加入本地书架`, 'success');
        if (goPractice) {
          const ch = existingProg?.chapterIndex || 0;
          const pg = existingProg?.pageIndex || 0;
          location.hash = `#/practice/${encodeURIComponent(book.id)}/${ch}/${pg}`;
        } else {
          location.hash = `#/book/${encodeURIComponent(book.id)}`;
        }
      } catch (err) {
        showToast(`保存失败：${err.message}`, 'error');
      }
    };

    previewSlot.querySelector('#btn-confirm-import')?.addEventListener('click', () => doSave(true));
    previewSlot.querySelector('#btn-confirm-detail')?.addEventListener('click', () => doSave(false));
  };

  const handleSingleFile = async (file) => {
    if (!file) return;
    previewSlot.innerHTML = '';
    try {
      const wpp = store.settings.wordsPerPage || 280;
      if (/\.txt$/i.test(file.name)) {
        setProgress(50, '正在读取文本文件…');
        const text = await file.text();
        const parsed = await parsePlainTextBook({
          title: file.name.replace(/\.txt$/i, ''),
          author: 'TXT 导入',
          rawText: text,
          wordsPerPage: wpp,
        });
        setProgress(100, '读取完成！');
        await saveFullBook(parsed);
        window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'book-added', bookId: parsed.book.id } }));
        showToast(`《${parsed.book.title}》已导入`, 'success');
        location.hash = `#/practice/${encodeURIComponent(parsed.book.id)}/0/0`;
        return;
      }

      if (!/\.epub$/i.test(file.name)) {
        showToast('请选择 .epub 或 .txt 文件', 'error');
        return;
      }

      const buf = await file.arrayBuffer();
      pendingParsed = await parseEpubFile(buf, {
        fileName: file.name,
        wordsPerPage: wpp,
        onProgress: setProgress,
      });
      await renderPreview(pendingParsed);
    } catch (err) {
      console.error(err);
      progressBox.classList.add('hidden');
      showToast(`解析失败：${err.message}`, 'error', 4200);
    }
  };

  const handleBatchFiles = async (fileList) => {
    if (isBatchRunning) {
      showToast('当前正在批量导入中，请稍候…', 'info');
      return;
    }
    isBatchRunning = true;
    const files = [...fileList];
    const wpp = store.settings.wordsPerPage || 280;
    const items = files.map((file, idx) => ({
      idx,
      file,
      status: 'pending', // 'pending' | 'parsing' | 'done' | 'error'
      title: file.name,
      bookId: '',
      meta: '',
      matchedProgress: false,
      error: '',
    }));

    const renderBatchPanel = (finished = false) => {
      const doneCount = items.filter((it) => it.status === 'done').length;
      const errCount = items.filter((it) => it.status === 'error').length;
      const processed = doneCount + errCount;
      const pct = Math.round((processed / Math.max(1, items.length)) * 100);
      setProgress(
        pct,
        finished
          ? `批量导入完成：成功 ${doneCount} 本${errCount ? `，失败 ${errCount} 本` : ''}`
          : `正在批量导入 ${Math.min(processed + 1, items.length)} / ${items.length}…`,
      );

      previewSlot.innerHTML = `
        <div class="import-preview">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px;">
            <div>
              <div style="font-size:11.5px;color:var(--accent);font-weight:700;letter-spacing:0.1em;">
                ${finished ? '批量导入完成' : '正在顺序解析与上架…'}
              </div>
              <h3 style="margin:3px 0 0;color:var(--text-strong);font-size:16.5px;">
                成功 ${doneCount} / ${items.length} 本${errCount ? ` · 失败 ${errCount} 本` : ''}
              </h3>
            </div>
            ${
              finished
                ? `<div style="display:flex;gap:8px;">
                    <a href="#/books" class="btn btn-primary btn-sm">前往书架查看全部 →</a>
                  </div>`
                : ''
            }
          </div>

          <div class="batch-list">
            ${items
              .map((it) => {
                const icon =
                  it.status === 'done'
                    ? '<span class="badge badge-success">✓ 已上架</span>'
                    : it.status === 'error'
                      ? '<span class="badge" style="color:var(--error);border-color:rgba(248,113,113,0.4);">✕ 失败</span>'
                      : it.status === 'parsing'
                        ? '<span class="badge badge-blue">解析中…</span>'
                        : '<span class="badge">等待中</span>';
                const titleNode =
                  it.status === 'done' && it.bookId
                    ? `<a href="#/book/${encodeURIComponent(it.bookId)}" class="batch-title">${escapeHtml(it.title)}</a>`
                    : `<span class="batch-title">${escapeHtml(it.title)}</span>`;
                return `
                  <div class="batch-row status-${it.status}">
                    <div class="batch-info">
                      ${titleNode}
                      <div class="batch-sub">
                        ${
                          it.status === 'error'
                            ? `<span style="color:var(--error);">${escapeHtml(it.error)}</span>`
                            : escapeHtml(it.meta || it.file.name)
                        }
                        ${it.matchedProgress ? ' · <strong style="color:var(--warn);">✨ 已自动恢复原有进度</strong>' : ''}
                      </div>
                    </div>
                    ${icon}
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      `;
    };

    renderBatchPanel(false);

    try {
      for (const it of items) {
        it.status = 'parsing';
        renderBatchPanel(false);
        await tick();

        try {
          const name = it.file.name;
          let parsed = null;
          if (/\.epub$/i.test(name)) {
            const buf = await it.file.arrayBuffer();
            parsed = await parseEpubFile(buf, { fileName: name, wordsPerPage: wpp });
          } else if (/\.txt$/i.test(name)) {
            const text = await it.file.text();
            parsed = await parsePlainTextBook({
              title: name.replace(/\.txt$/i, ''),
              author: 'TXT 导入',
              rawText: text,
              wordsPerPage: wpp,
            });
          } else {
            throw new Error('不支持的文件格式（仅支持 .epub / .txt）');
          }

          const existingProg = await getProgress(parsed.book.id);
          await saveFullBook(parsed);
          if (targetFolderId) await assignBooksToCollection(parsed.book.id, targetFolderId);
          window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'book-added', bookId: parsed.book.id } }));

          it.status = 'done';
          it.bookId = parsed.book.id;
          it.title = parsed.book.title;
          it.matchedProgress = !!existingProg;
          const langPair = parsed.book.isBilingual
            ? `${langLabel(parsed.book.language)} ↔ ${langLabel(parsed.book.transLanguage)}`
            : `${langLabel(parsed.book.language)} 单语`;
          it.meta = `${langPair} · ${formatLabel(parsed.book.bilingualFormat)} · ${parsed.book.chapterCount} 章 / ${parsed.book.totalPages} 页`;
        } catch (err) {
          it.status = 'error';
          it.error = err.message || '解析失败';
        }

        renderBatchPanel(false);
        await tick();
      }

      renderBatchPanel(true);
      const ok = items.filter((i) => i.status === 'done').length;
      const fail = items.length - ok;
      showToast(
        `批量导入完成：成功上架 ${ok} 本${fail ? `（${fail} 本失败）` : ''}`,
        fail && !ok ? 'error' : 'success',
        3600,
      );
    } finally {
      isBatchRunning = false;
    }
  };

  const handleFiles = (fileList) => {
    if (!fileList || !fileList.length) return;
    if (fileList.length === 1) {
      handleSingleFile(fileList[0]);
    } else {
      handleBatchFiles(fileList);
    }
  };

  fileInput.addEventListener('change', (e) => {
    const files = [...(e.target.files || [])];
    fileInput.value = '';
    handleFiles(files);
  });
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    if (e.dataTransfer.files?.length) handleFiles([...e.dataTransfer.files]);
  });

  root.querySelector('#btn-create-paste')?.addEventListener('click', async () => {
    const title = root.querySelector('#paste-title').value;
    const rawText = root.querySelector('#paste-body').value;
    const bilingualAlternating = root.querySelector('#paste-bilingual').checked;
    try {
      const parsed = await parsePlainTextBook({
        title: title || '快速练习文本',
        author: '自定义粘贴',
        rawText,
        bilingualAlternating,
        wordsPerPage: store.settings.wordsPerPage || 280,
      });
      await saveFullBook(parsed);
      window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'book-added', bookId: parsed.book.id } }));
      showToast('已创建练习本，即将进入打字台', 'success');
      location.hash = `#/practice/${encodeURIComponent(parsed.book.id)}/0/0`;
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}
