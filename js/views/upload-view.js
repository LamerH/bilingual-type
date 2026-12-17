/**
 * Upload & Paste Import View.
 * Native zero-server parsing for single-language EPUBs, bilingual-epub-studio outputs
 * (parallel / details / popup / swap), plain TXT files, and clipboard text.
 */

import { getProgress, saveFullBook } from '../db.js';
import { parseEpubFile, parsePlainTextBook } from '../epub/parser.js';
import { store } from '../store.js';
import { escapeHtml, formatLabel, langLabel, showToast } from '../utils.js';

export function renderUploadView(root) {
  let pendingParsed = null;

  root.innerHTML = `
    <div class="container">
      <div class="page-header">
        <div>
          <h1 class="page-title">导入书籍与练习文本</h1>
          <p class="page-subtitle">全部文件仅在浏览器本地内存中解析并存入 IndexedDB，绝不上传至任何服务器</p>
        </div>
      </div>

      <div class="upload-grid">
        <!-- Left: File Dropzone -->
        <div>
          <div class="dropzone" id="epub-dropzone">
            <input type="file" id="epub-file-input" accept=".epub,.txt,application/epub+zip,text/plain" />
            <div class="dropzone-icon">
              <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8">
                <path d="M12 16V5m0 0-4.5 4.5M12 5l4.5 4.5M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>
              </svg>
            </div>
            <h3>拖入或选择 .epub / .txt 文件</h3>
            <p>自动识别单语外文书 &amp; Bilingual EPUB Studio 全部 4 种双语格式（上下对照 / 折叠 / EPUB3 弹窗 / 换芯）</p>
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

  const handleFile = async (file) => {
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

  fileInput.addEventListener('change', (e) => handleFile(e.target.files[0]));
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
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
