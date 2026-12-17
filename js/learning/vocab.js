/**
 * Vocabulary Notebook Helpers: Slide-out Drawer, Anki TSV / Markdown Export, and Vocab Drill Book Builder.
 */

import { deleteVocabItem, getAllVocab, saveFullBook, saveVocabItem } from '../db.js';
import { store } from '../store.js';
import { countWords, downloadFile, escapeHtml, showToast, uid } from '../utils.js';
import { tts } from './tts.js';

export function closeVocabDrawer() {
  document.getElementById('vocab-drawer')?.classList.add('hidden');
  document.getElementById('drawer-backdrop')?.classList.add('hidden');
}

export async function openVocabDrawer({ bookId = '', onClose = () => {} } = {}) {
  const drawer = document.getElementById('vocab-drawer');
  const backdrop = document.getElementById('drawer-backdrop');
  if (!drawer || !backdrop) return;

  let onlyThisBook = !!bookId;

  const render = async () => {
    const all = await getAllVocab();
    store.setVocabCache(all);
    const items = onlyThisBook && bookId ? all.filter((v) => v.bookId === bookId) : all;

    drawer.innerHTML = `
      <div class="drawer-head">
        <h3>生词本 (${items.length})</h3>
        <div style="display:flex;gap:6px;align-items:center;">
          ${bookId ? `<button type="button" class="btn btn-sm ${onlyThisBook ? 'btn-primary' : ''}" id="dr-scope">${onlyThisBook ? '仅本书' : '全部'}</button>` : ''}
          <a href="#/vocab" class="btn btn-sm" id="dr-full">完整视图</a>
          <button type="button" class="icon-btn" id="dr-close">✕</button>
        </div>
      </div>
      <div class="drawer-body">
        ${
          items.length === 0
            ? `<div class="empty-state" style="padding:36px 12px;"><p>还没有收藏生词。<br/>在正文里<strong>单击任意单词</strong>或<strong>划选短语</strong>即可查词并一键收藏。</p></div>`
            : items
                .map(
                  (v) => `
                    <div class="vocab-card" style="margin-bottom:10px;padding:12px 14px;">
                      <div class="vocab-card-head">
                        <div>
                          <span class="vocab-term" style="font-size:15.5px;">${escapeHtml(v.term)}</span>
                          ${v.phonetic ? `<span style="font-family:var(--font-mono);font-size:11.5px;color:var(--accent);margin-left:6px;">${escapeHtml(v.phonetic)}</span>` : ''}
                        </div>
                        <div style="display:flex;gap:4px;">
                          <button type="button" class="icon-btn dr-speak" data-term="${escapeHtml(v.term)}" data-lang="${escapeHtml(v.lang || 'en')}" title="朗读">🔊</button>
                          <button type="button" class="icon-btn dr-del" data-id="${escapeHtml(v.id)}" title="删除">🗑</button>
                        </div>
                      </div>
                      <div class="vocab-meaning" style="font-size:13px;">${escapeHtml(v.meaning)}</div>
                      ${v.sentence ? `<div class="vocab-sentence" style="font-size:12px;">${escapeHtml(v.sentence.slice(0, 160))}${v.sentence.length > 160 ? '…' : ''}</div>` : ''}
                    </div>
                  `,
                )
                .join('')
        }
      </div>
    `;

    drawer.querySelector('#dr-close')?.addEventListener('click', () => { closeVocabDrawer(); onClose(); });
    drawer.querySelector('#dr-full')?.addEventListener('click', () => { closeVocabDrawer(); onClose(); });
    drawer.querySelector('#dr-scope')?.addEventListener('click', () => { onlyThisBook = !onlyThisBook; render(); });
    drawer.querySelectorAll('.dr-speak').forEach((btn) => {
      btn.addEventListener('click', () => tts.speak(btn.dataset.term, btn.dataset.lang));
    });
    drawer.querySelectorAll('.dr-del').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await deleteVocabItem(btn.dataset.id);
        window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'vocab' } }));
        render();
      });
    });
  };

  backdrop.onclick = () => { closeVocabDrawer(); onClose(); };
  drawer.classList.remove('hidden');
  backdrop.classList.remove('hidden');
  await render();
}

export function exportVocabAnkiTsv(items) {
  const cleanCell = (s) => String(s || '').replace(/\t/g, ' ').replace(/\r?\n/g, '<br>');
  const rows = items.map((v) => {
    const front = `${cleanCell(v.term)}${v.phonetic ? ` <small>${cleanCell(v.phonetic)}</small>` : ''}`;
    const back = [
      cleanCell(v.meaning),
      v.sentence ? `<br><i>${cleanCell(v.sentence)}</i>` : '',
      v.translation ? `<br>${cleanCell(v.translation)}` : '',
    ].join('');
    const tags = (v.bookTitle || 'BilingualType').replace(/\s+/g, '_');
    return `${front}\t${back}\t${tags}`;
  });
  downloadFile(`bilingualtype-vocab-anki-${new Date().toISOString().slice(0, 10)}.tsv`, rows.join('\n'), 'text/tab-separated-values;charset=utf-8');
}

export function exportVocabMarkdown(items) {
  const lines = [
    `# BilingualType 生词本导出 (${new Date().toLocaleDateString()})`,
    '',
    `共 ${items.length} 条记录`,
    '',
  ];
  for (const v of items) {
    lines.push(`## ${v.term}${v.phonetic ? ` \`${v.phonetic}\`` : ''}`);
    lines.push(`- **释义**：${v.meaning}`);
    if (v.sentence) lines.push(`- **原句**：${v.sentence}`);
    if (v.translation) lines.push(`- **译文**：${v.translation}`);
    if (v.aiNote) lines.push(`- **AI 笔记**：\n\n  ${v.aiNote.replace(/\n/g, '\n  ')}`);
    if (v.bookTitle) lines.push(`- **出处**：《${v.bookTitle}》${v.chapterTitle ? ` · ${v.chapterTitle}` : ''}`);
    lines.push('');
  }
  downloadFile(`bilingualtype-vocab-${new Date().toISOString().slice(0, 10)}.md`, lines.join('\n'), 'text/markdown;charset=utf-8');
}

export async function toggleVocabMastery(item) {
  const updated = { ...item, mastery: item.mastery ? 0 : 1, updatedAt: Date.now() };
  await saveVocabItem(updated);
  const all = await getAllVocab();
  store.setVocabCache(all);
  window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'vocab' } }));
  return updated;
}

/**
 * Create a temporary "Vocab Drill" typing book from selected vocabulary sentences!
 */
export async function launchVocabDrill(items) {
  const usable = items.filter((v) => v.sentence || v.term);
  if (!usable.length) {
    showToast('生词本为空，无法生成特训', 'error');
    return;
  }
  const paragraphs = usable.slice(0, 30).map((v) => ({
    text: v.sentence || v.term,
    rubyHtml: '',
    translation: `[${v.term}] ${v.meaning}${v.translation ? `\n${v.translation}` : ''}`,
    isHeading: false,
    images: [],
    trailingImages: [],
  }));

  const bookId = 'vocab_drill_latest';
  const wordCount = paragraphs.reduce((s, p) => s + countWords(p.text), 0);
  const charCount = paragraphs.reduce((s, p) => s + p.text.length, 0);
  const chapter = {
    id: `${bookId}::0`,
    bookId,
    index: 0,
    title: `生词原句特训 (${paragraphs.length} 句)`,
    paragraphs,
    wordCount,
    charCount,
  };
  const book = {
    id: bookId,
    title: '生词原句打字特训',
    author: 'BilingualType Vocab Drill',
    description: '根据你的生词本自动汇总的原书上下文句子，边打字边强化记忆。',
    year: String(new Date().getFullYear()),
    language: usable[0].lang || 'en',
    transLanguage: 'zh',
    isBilingual: true,
    bilingualFormat: 'pasted',
    translatedRatio: 100,
    totalWords: wordCount,
    totalChars: charCount,
    totalPages: 1,
    chapterCount: 1,
    chaptersMeta: [{ index: 0, title: chapter.title, wordCount, charCount, paraCount: paragraphs.length, pageCount: 1 }],
    coverAssetId: null,
    isDemo: false,
    createdAt: Date.now(),
    lastOpenedAt: Date.now(),
  };

  await saveFullBook({ book, chapters: [chapter], assets: [] });
  showToast('已生成生词原句特训，即将进入练习！', 'success');
  location.hash = `#/practice/${encodeURIComponent(bookId)}/0/0`;
}
