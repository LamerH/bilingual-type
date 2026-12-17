/**
 * Full Vocabulary Notebook Management View.
 * Search, filter by mastery/book, listen to TTS, launch Vocab Sentence Drill,
 * and export to Anki TSV or Markdown.
 */

import { deleteVocabItem, getAllVocab } from '../db.js';
import {
  exportVocabAnkiTsv,
  exportVocabMarkdown,
  launchVocabDrill,
  toggleVocabMastery,
} from '../learning/vocab.js';
import { tts } from '../learning/tts.js';
import { store } from '../store.js';
import { escapeHtml, showToast } from '../utils.js';

function highlightTermInSentence(sentence, term) {
  const safe = escapeHtml(sentence || '');
  if (!term) return safe;
  const escapedTerm = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return safe.replace(new RegExp(`(${escapedTerm})`, 'ig'), '<mark>$1</mark>');
}

export async function renderVocabView(root) {
  let all = await getAllVocab();
  store.setVocabCache(all);

  let query = '';
  let masteryFilter = 'all'; // 'all' | 'learning' | 'mastered'
  let bookFilter = 'all';

  const render = () => {
    const booksMap = new Map();
    for (const v of all) {
      if (v.bookId && v.bookTitle) booksMap.set(v.bookId, v.bookTitle);
    }

    const filtered = all.filter((v) => {
      if (masteryFilter === 'learning' && v.mastery) return false;
      if (masteryFilter === 'mastered' && !v.mastery) return false;
      if (bookFilter !== 'all' && v.bookId !== bookFilter) return false;
      if (query) {
        const q = query.toLowerCase();
        const hay = `${v.term} ${v.meaning} ${v.sentence}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const cardsHtml = filtered.length
      ? filtered
          .map(
            (v) => `
              <article class="vocab-card">
                <div class="vocab-card-head">
                  <div>
                    <span class="vocab-term">${escapeHtml(v.term)}</span>
                    ${v.phonetic ? `<span style="font-family:var(--font-mono);font-size:12px;color:var(--accent);margin-left:8px;">${escapeHtml(v.phonetic)}</span>` : ''}
                  </div>
                  <div style="display:flex;gap:4px;">
                    <button type="button" class="icon-btn v-speak" data-term="${escapeHtml(v.term)}" data-lang="${escapeHtml(v.lang || 'en')}" title="朗读">🔊</button>
                    <button type="button" class="btn btn-sm ${v.mastery ? 'btn-primary' : ''}" data-mastery="${escapeHtml(v.id)}">${v.mastery ? '✓ 已掌握' : '学习中'}</button>
                    <button type="button" class="icon-btn v-del" data-id="${escapeHtml(v.id)}" title="删除">🗑</button>
                  </div>
                </div>
                <div class="vocab-meaning">${escapeHtml(v.meaning)}</div>
                ${v.sentence ? `<div class="vocab-sentence">${highlightTermInSentence(v.sentence, v.term)}</div>` : ''}
                ${v.translation ? `<div style="font-size:12.5px;color:var(--trans-text);">${escapeHtml(v.translation)}</div>` : ''}
                ${v.aiNote ? `<details style="font-size:12.5px;color:var(--text-muted);"><summary style="cursor:pointer;color:var(--accent);">查看 AI 语境笔记</summary><div style="margin-top:6px;white-space:pre-wrap;">${escapeHtml(v.aiNote)}</div></details>` : ''}
                <div class="vocab-foot">
                  <span>${v.bookTitle ? `《${escapeHtml(v.bookTitle)}》` : '自定义'}</span>
                  <span>${new Date(v.createdAt || Date.now()).toLocaleDateString()}</span>
                </div>
              </article>
            `,
          )
          .join('')
      : `
        <div class="empty-state" style="grid-column:1/-1;">
          <h3>${all.length ? '没有匹配的生词' : '生词本还是空的'}</h3>
          <p>${all.length ? '尝试清空搜索关键词或筛选条件。' : '在打字或阅读过程中，单击任意单词或划选短语即可查词并一键收入生词本。'}</p>
        </div>
      `;

    root.innerHTML = `
      <div class="container">
        <div class="page-header">
          <div>
            <h1 class="page-title">生词本 (${all.length})</h1>
            <p class="page-subtitle">保留原书语境例句与对照译文 · 支持一键导出 Anki 与生词原句打字特训</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary" id="btn-vocab-drill" ${filtered.length === 0 ? 'disabled' : ''}>⌨️ 生词原句打字特训</button>
            <button type="button" class="btn" id="btn-export-anki" ${filtered.length === 0 ? 'disabled' : ''}>导出 Anki (.tsv)</button>
            <button type="button" class="btn" id="btn-export-md" ${filtered.length === 0 ? 'disabled' : ''}>导出 Markdown</button>
          </div>
        </div>

        <div class="vocab-toolbar">
          <input type="search" class="input vocab-search" id="vocab-search" placeholder="搜索生词、释义或例句…" value="${escapeHtml(query)}" />
          <select class="select" id="vocab-mastery" style="width:140px;">
            <option value="all" ${masteryFilter === 'all' ? 'selected' : ''}>全部状态</option>
            <option value="learning" ${masteryFilter === 'learning' ? 'selected' : ''}>学习中</option>
            <option value="mastered" ${masteryFilter === 'mastered' ? 'selected' : ''}>已掌握</option>
          </select>
          <select class="select" id="vocab-book" style="width:220px;">
            <option value="all" ${bookFilter === 'all' ? 'selected' : ''}>全部书籍</option>
            ${[...booksMap.entries()]
              .map(([id, t]) => `<option value="${escapeHtml(id)}" ${bookFilter === id ? 'selected' : ''}>${escapeHtml(t)}</option>`)
              .join('')}
          </select>
        </div>

        <section class="vocab-list">${cardsHtml}</section>
      </div>
    `;

    root.querySelector('#vocab-search')?.addEventListener('input', (e) => {
      query = e.target.value;
      render();
      const inp = root.querySelector('#vocab-search');
      if (inp) { inp.focus(); inp.setSelectionRange(query.length, query.length); }
    });
    root.querySelector('#vocab-mastery')?.addEventListener('change', (e) => { masteryFilter = e.target.value; render(); });
    root.querySelector('#vocab-book')?.addEventListener('change', (e) => { bookFilter = e.target.value; render(); });

    root.querySelector('#btn-vocab-drill')?.addEventListener('click', () => launchVocabDrill(filtered));
    root.querySelector('#btn-export-anki')?.addEventListener('click', () => {
      exportVocabAnkiTsv(filtered);
      showToast('已导出 Anki TSV 文件', 'success');
    });
    root.querySelector('#btn-export-md')?.addEventListener('click', () => {
      exportVocabMarkdown(filtered);
      showToast('已导出 Markdown 生词笔记', 'success');
    });

    root.querySelectorAll('.v-speak').forEach((btn) => {
      btn.addEventListener('click', () => tts.speak(btn.dataset.term, btn.dataset.lang));
    });
    root.querySelectorAll('[data-mastery]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const target = all.find((v) => v.id === btn.dataset.mastery);
        if (target) {
          await toggleVocabMastery(target);
          all = await getAllVocab();
          render();
        }
      });
    });
    root.querySelectorAll('.v-del').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await deleteVocabItem(btn.dataset.id);
        all = await getAllVocab();
        store.setVocabCache(all);
        window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'vocab' } }));
        showToast('已删除生词', 'info');
        render();
      });
    });
  };

  render();
}
