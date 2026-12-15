/**
 * Shared UI helpers, formatting, and pagination utilities.
 */

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function countWords(text) {
  const s = (text || '').trim();
  if (!s) return 0;
  // Count CJK chars + Latin/word tokens cleanly
  const cjk = (s.match(/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const nonCjk = s.replace(/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/g, ' ').trim();
  const latinWords = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0;
  // Treat ~2.2 CJK chars as roughly 1 English-equivalent word for pacing/pagination
  return latinWords + Math.round(cjk / 2.2);
}

export function formatDuration(seconds) {
  const sec = Math.max(0, Math.round(seconds || 0));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm ? `${h}h ${rm}m` : `${h}h`;
}

export function estimateTypingTime(totalWords, wpm = 45) {
  if (!totalWords) return '~1m';
  const mins = Math.max(1, Math.round(totalWords / Math.max(15, wpm)));
  return '~' + formatDuration(mins * 60);
}

export function langLabel(code) {
  const map = {
    en: 'EN',
    ja: 'JA',
    zh: 'ZH',
    fr: 'FR',
    de: 'DE',
    es: 'ES',
    other: 'TEXT',
  };
  return map[(code || '').toLowerCase()] || (code || 'EN').toUpperCase();
}

export function formatLabel(fmt) {
  const map = {
    'studio-popup': 'Studio 弹窗双语',
    'studio-details': 'Studio 折叠双语',
    'studio-parallel': 'Studio 上下双语',
    'swap-parallel': '双语换芯/野生双语',
    'bilingual-demo': '内置双语示范',
    'monolingual': '单语原版',
    'pasted': '粘贴文本',
  };
  return map[fmt] || fmt || '单语';
}

/**
 * Paginate a chapter's paragraphs cleanly at paragraph boundaries,
 * targeting `wordsPerPage` words (e.g. 200~400 words) so typing DOM stays fast and crisp.
 *
 * Returns array of pages: [{ pageIndex, startPara, endPara, paragraphs, wordCount, charCount }]
 */
export function paginateParagraphs(paragraphs, wordsPerPage = 280) {
  const target = Math.max(120, Math.min(600, Number(wordsPerPage) || 280));
  if (!paragraphs || !paragraphs.length) return [];

  const pages = [];
  let cur = [];
  let startPara = 0;
  let curWords = 0;
  let curChars = 0;

  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i];
    const w = Math.max(1, countWords(p.text || ''));
    const c = (p.text || '').length;

    // Never split off a heading alone at the bottom of a page
    const prevIsHeadingOnly = cur.length === 1 && cur[0].isHeading;
    if (cur.length > 0 && !prevIsHeadingOnly && curWords + w > target && curWords >= target * 0.55) {
      pages.push({
        pageIndex: pages.length,
        startPara,
        endPara: i - 1,
        paragraphs: cur,
        wordCount: curWords,
        charCount: curChars,
      });
      cur = [];
      startPara = i;
      curWords = 0;
      curChars = 0;
    }

    cur.push({ ...p, _chapterParaIdx: i });
    curWords += w;
    curChars += c;
  }

  if (cur.length) {
    pages.push({
      pageIndex: pages.length,
      startPara,
      endPara: paragraphs.length - 1,
      paragraphs: cur,
      wordCount: curWords,
      charCount: curChars,
    });
  }
  return pages;
}

/**
 * Deterministic pleasant cover gradient for books without an embedded cover image.
 */
export function coverGradient(title) {
  const palettes = [
    'linear-gradient(145deg, #1e3a5f 0%, #0f172a 100%)',
    'linear-gradient(145deg, #134e4a 0%, #0f172a 100%)',
    'linear-gradient(145deg, #3b2667 0%, #16192c 100%)',
    'linear-gradient(145deg, #5c2b29 0%, #1c1419 100%)',
    'linear-gradient(145deg, #1f4037 0%, #142220 100%)',
    'linear-gradient(145deg, #2b3a67 0%, #151b30 100%)',
  ];
  let hash = 0;
  for (let i = 0; i < (title || '').length; i++) {
    hash = ((hash << 5) - hash + title.charCodeAt(i)) | 0;
  }
  return palettes[Math.abs(hash) % palettes.length];
}

export function showToast(msg, type = 'info', duration = 2600) {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 180ms ease';
    setTimeout(() => el.remove(), 200);
  }, duration);
}

export function openModal(title, bodyHtml, onBind = () => {}) {
  const root = document.getElementById('modal-root');
  if (!root) return;
  root.innerHTML = `
    <div class="modal-card" role="document">
      <div class="modal-header">
        <h3>${escapeHtml(title)}</h3>
        <button type="button" class="icon-btn" id="modal-close-btn" aria-label="关闭">✕</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
    </div>
  `;
  root.classList.remove('hidden');
  const close = () => {
    root.classList.add('hidden');
    root.innerHTML = '';
  };
  root.querySelector('#modal-close-btn')?.addEventListener('click', close);
  root.onclick = (e) => { if (e.target === root) close(); };
  onBind(root, close);
  return close;
}

export function downloadFile(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
