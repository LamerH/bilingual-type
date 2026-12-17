/**
 * Unified Sync Coordinator (v1.1).
 * Connects local data mutations (`bt-data-changed`) to:
 *  - Debounced GitHub Secret Gist bidirectional smart sync
 *  - Debounced Local Folder Auto-Mirror (with explicit re-auth state on permission expiry)
 *  - Topbar compact status button + 7-day gentle backup reminder
 */

import { getAllSessions, getAllVocab } from '../db.js';
import { store } from '../store.js';
import { showToast } from '../utils.js';
import {
  initFolderMirror,
  mirrorBookToFolder,
  mirrorStateToFolder,
  reauthorizeMirrorFolder,
} from './folder-mirror.js';
import { isGistConfigured, syncWithGist } from './gist-sync.js';

let gistTimer = null;
let folderTimer = null;
let syncingNow = false;
let initialized = false;

export async function refreshBackupReminder() {
  const hasAutoProtection = isGistConfigured() || store.runtime.folderStatus === 'granted';
  if (hasAutoProtection) {
    store.setRuntime({ needsBackupReminder: false });
    return;
  }
  const [sessions, vocab] = await Promise.all([getAllSessions(), getAllVocab()]);
  const hasMeaningfulData = sessions.length >= 2 || vocab.length >= 3;
  const daysSince = (Date.now() - (store.settings.lastBackupAt || 0)) / (1000 * 60 * 60 * 24);
  store.setRuntime({ needsBackupReminder: hasMeaningfulData && daysSince >= 7 });
}

export function scheduleAutoSync(detail = {}) {
  // 1. Local Folder Mirror (fast 1.2s debounce)
  if (store.settings.folderAutoMirror && store.runtime.folderStatus === 'granted') {
    if (detail.kind === 'book-added' && detail.bookId) {
      mirrorBookToFolder(detail.bookId).catch(() => {});
    }
    if (folderTimer) clearTimeout(folderTimer);
    folderTimer = setTimeout(() => {
      mirrorStateToFolder(store.settings).catch(() => {});
    }, 1200);
  }

  // 2. GitHub Secret Gist Sync (gentle 3.5s debounce)
  if (store.settings.gistAutoSync && isGistConfigured()) {
    if (gistTimer) clearTimeout(gistTimer);
    gistTimer = setTimeout(() => {
      if (syncingNow) return;
      syncingNow = true;
      syncWithGist()
        .catch((err) => console.warn('Auto Gist sync failed:', err))
        .finally(() => { syncingNow = false; });
    }, 3500);
  }
}

export async function triggerManualSync({ silent = false } = {}) {
  if (syncingNow) return;
  const hasGist = isGistConfigured();
  const folderSt = store.runtime.folderStatus;

  if (!hasGist && folderSt !== 'granted' && folderSt !== 'needs-auth') {
    location.hash = '#/settings';
    if (!silent) showToast('可在「同步与防丢备份」中开启 GitHub Gist 云同步或本地目录镜像', 'info', 3000);
    return;
  }

  if (folderSt === 'needs-auth') {
    try {
      await reauthorizeMirrorFolder();
      await mirrorStateToFolder(store.settings);
      if (!silent) showToast('本地镜像目录已重新授权并完成同步！', 'success');
    } catch (err) {
      if (!silent) showToast(err.message, 'error', 3600);
    }
  } else if (folderSt === 'granted') {
    await mirrorStateToFolder(store.settings).catch(() => {});
  }

  if (hasGist) {
    syncingNow = true;
    try {
      const res = await syncWithGist();
      if (!silent) {
        const extra = res.pulled?.inlineRestored ? `（含恢复 ${res.pulled.inlineRestored} 篇短文）` : '';
        showToast(`云端同步完成${extra}`, 'success', 2400);
      }
      window.dispatchEvent(new CustomEvent('bt-sync-completed'));
    } catch (err) {
      if (!silent) showToast(`云同步失败：${err.message}`, 'error', 4200);
    } finally {
      syncingNow = false;
    }
  }
}

export async function initSyncManager() {
  if (initialized) return;
  initialized = true;

  // 1. Check saved local directory handle permission (sets 'needs-auth' if expired after browser restart)
  await initFolderMirror();

  // 2. Listen to local data mutations
  window.addEventListener('bt-data-changed', (ev) => {
    scheduleAutoSync(ev.detail || {});
  });
  store.addEventListener('settings', (ev) => {
    if (!ev.detail?.silentSync) scheduleAutoSync({ kind: 'settings' });
  });

  // 3. Background Gist pull on startup if configured
  if (isGistConfigured() && store.settings.gistAutoSync) {
    syncingNow = true;
    syncWithGist()
      .then(() => window.dispatchEvent(new CustomEvent('bt-sync-completed')))
      .catch((err) => console.warn('Startup Gist sync skipped:', err))
      .finally(() => { syncingNow = false; });
  } else if (store.settings.lastGistSyncAt) {
    store.setRuntime({
      syncStatus: 'synced',
      syncMessage: `上次同步 ${new Date(store.settings.lastGistSyncAt).toLocaleDateString()}`,
    });
  }

  await refreshBackupReminder();
}
