/**
 * BilingualType SPA Entry & Hash Router.
 */

import { getAllVocab } from './db.js';
import { closeLookupPopover } from './learning/lookup.js';
import { closeVocabDrawer } from './learning/vocab.js';
import { store } from './store.js';
import { showToast } from './utils.js';
import { renderBooksView } from './views/books-view.js';
import { renderDetailView } from './views/detail-view.js';
import { renderPracticeView } from './views/practice-view.js';
import { renderSettingsView } from './views/settings-view.js';
import { renderStatsView } from './views/stats-view.js';
import { renderUploadView } from './views/upload-view.js';
import { renderVocabView } from './views/vocab-view.js';

let currentCleanup = null;

function setActiveNav(navId) {
  document.querySelectorAll('[data-nav]').forEach((el) => {
    el.classList.toggle('active', el.dataset.nav === navId);
  });
}

function parseRoute() {
  const raw = (location.hash || '#/books').replace(/^#/, '');
  const [pathPart, queryPart] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean).map(decodeURIComponent);
  const query = new URLSearchParams(queryPart || '');
  return { segments, query };
}

async function renderRoute() {
  if (typeof currentCleanup === 'function') {
    try { currentCleanup(); } catch {}
    currentCleanup = null;
  }
  closeLookupPopover();
  closeVocabDrawer();

  const root = document.getElementById('view-root');
  if (!root) return;

  const { segments, query } = parseRoute();
  const page = segments[0] || 'books';

  try {
    if (page === 'books' || page === 'home') {
      setActiveNav('books');
      await renderBooksView(root);
    } else if (page === 'book' && segments[1]) {
      setActiveNav('books');
      await renderDetailView(root, segments[1]);
    } else if (page === 'practice' && segments[1]) {
      setActiveNav('books');
      currentCleanup = await renderPracticeView(root, {
        bookId: segments[1],
        chapterIndex: Number(segments[2] || 0),
        pageIndex: Number(segments[3] || 0),
        initialMode: query.get('mode') || 'typing',
      });
    } else if (page === 'vocab') {
      setActiveNav('vocab');
      await renderVocabView(root);
    } else if (page === 'stats') {
      setActiveNav('stats');
      await renderStatsView(root);
    } else if (page === 'upload') {
      setActiveNav('upload');
      renderUploadView(root);
    } else if (page === 'settings') {
      setActiveNav('settings');
      await renderSettingsView(root);
    } else {
      setActiveNav('books');
      await renderBooksView(root);
    }
  } catch (err) {
    console.error('Route render failed:', err);
    root.innerHTML = `
      <div class="container">
        <div class="empty-state">
          <h3>页面加载出错</h3>
          <p>${err.message || err}</p>
          <a href="#/books" class="btn btn-primary">返回书架</a>
        </div>
      </div>
    `;
  }
}

async function bootstrap() {
  store.applyAppearance();

  // Hydrate vocab count badge & in-text vocab highlight set
  try {
    const vocab = await getAllVocab();
    store.setVocabCache(vocab);
  } catch {}

  document.getElementById('btn-theme-cycle')?.addEventListener('click', () => {
    const next = store.cycleTheme();
    showToast(`已切换护眼主题：${next.name}`, 'info', 1600);
  });

  window.addEventListener('hashchange', renderRoute);
  if (!location.hash) {
    location.replace('#/books');
  } else {
    renderRoute();
  }
}

bootstrap();
