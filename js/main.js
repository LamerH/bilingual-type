/**
 * BilingualType SPA Entry & Hash Router (v1.1).
 * Startup sequence:
 *   1. Apply theme & typography
 *   2. Recover any synchronous hot-backup from abrupt F5 / tab close
 *   3. Migrate any legacy v1.0 random bookIds to deterministic content fingerprints
 *   4. Request browser persistent storage protection
 *   5. Initialize unified Sync Manager (Folder Mirror permission check + Gist background sync)
 */

import {
  getAllVocab,
  migrateLegacyBookFingerprints,
  recoverHotBackup,
  requestPersistentStorage,
} from './db.js';
import { closeLookupPopover } from './learning/lookup.js';
import { closeVocabDrawer } from './learning/vocab.js';
import { isGistConfigured } from './sync/gist-sync.js';
import { initSyncManager, triggerManualSync } from './sync/sync-manager.js';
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

function updateTopbarSyncPill() {
  const pill = document.getElementById('btn-topbar-sync');
  const lbl = document.getElementById('topbar-sync-label');
  if (!pill || !lbl) return;

  const rt = store.runtime;
  pill.className = 'sync-pill';

  if (rt.folderStatus === 'needs-auth') {
    pill.classList.add('is-warn');
    lbl.textContent = '目录待授权';
    pill.title = `本地镜像目录「${rt.folderName}」重启后需重新授权，点击一键恢复`;
    return;
  }
  if (rt.syncStatus === 'syncing') {
    pill.classList.add('is-syncing');
    lbl.textContent = '同步中';
    pill.title = rt.syncMessage || '正在同步…';
    return;
  }
  if (rt.syncStatus === 'error') {
    pill.classList.add('is-error');
    lbl.textContent = '同步异常';
    pill.title = rt.syncMessage || '同步出错，点击重试';
    return;
  }
  if (isGistConfigured() && rt.folderStatus === 'granted') {
    pill.classList.add('is-synced');
    lbl.textContent = '云+目录';
    pill.title = `GitHub Gist 云同步 & 本地目录「${rt.folderName}」双保护中（点击立即同步）`;
    return;
  }
  if (isGistConfigured()) {
    pill.classList.add('is-synced');
    lbl.textContent = '云已同步';
    pill.title = rt.syncMessage || 'GitHub Secret Gist 云同步已开启（点击立即同步）';
    return;
  }
  if (rt.folderStatus === 'granted') {
    pill.classList.add('is-synced');
    lbl.textContent = '目录镜像';
    pill.title = `本地目录「${rt.folderName}」自动镜像中（点击立即同步）`;
    return;
  }
  if (rt.needsBackupReminder) {
    pill.classList.add('is-warn');
    lbl.textContent = '建议备份';
    pill.title = '已有超过 7 天未备份，点击前往开启防丢保护';
    return;
  }
  lbl.textContent = '本地存储';
  pill.title = '点击配置 GitHub Gist 云同步或本地目录自动镜像';
}

async function renderRoute() {
  if (typeof currentCleanup === 'function') {
    const fn = currentCleanup;
    currentCleanup = null;
    try { await fn(); } catch {}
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
      await renderUploadView(root);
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

  // 1. Recover any synchronous hot-backup written during an abrupt refresh/close
  try { await recoverHotBackup(); } catch {}

  // 2. Migrate any v1.0 random book IDs to deterministic content fingerprints
  try { await migrateLegacyBookFingerprints(); } catch {}

  // 3. Request browser persistent storage protection
  try {
    const persisted = await requestPersistentStorage();
    store.setRuntime({ persisted });
  } catch {}

  // 4. Hydrate vocab badge
  try {
    const vocab = await getAllVocab();
    store.setVocabCache(vocab);
  } catch {}

  // 5. Wire topbar sync pill & runtime updates
  store.addEventListener('runtime', updateTopbarSyncPill);
  store.addEventListener('settings', updateTopbarSyncPill);
  document.getElementById('btn-topbar-sync')?.addEventListener('click', () => {
    triggerManualSync({ silent: false });
  });

  // Re-render current shelf/vocab/stats silently when startup cloud sync pulls new data
  window.addEventListener('bt-sync-completed', () => {
    const { segments } = parseRoute();
    const pg = segments[0] || 'books';
    if (['books', 'home', 'vocab', 'stats'].includes(pg)) {
      renderRoute();
    }
  });

  // Initialize folder permission check + background Gist pull
  await initSyncManager();
  updateTopbarSyncPill();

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
