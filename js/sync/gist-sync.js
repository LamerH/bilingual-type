/**
 * GitHub Secret Gist Bidirectional Smart-Merge Cloud Sync — Layer 2.
 *
 * - 100% browser CORS native (`https://api.github.com/gists`), zero backend required.
 * - Creates a private Secret Gist (`public: false`) holding `bilingualtype-sync.json`.
 * - Auto-discovers an existing BilingualType sync gist on new devices using only the Token.
 * - Smart-merges progress, vocab (+ soft-delete tombstones), sessions, catalog, and small pasted texts.
 */

import { exportLearningBackup, getAllVocab, importLearningBackup } from '../db.js';
import { store } from '../store.js';

const GIST_API = 'https://api.github.com/gists';
const GIST_FILENAME = 'bilingualtype-sync.json';
const GIST_DESC = 'BilingualType Cloud Sync Backup (auto-managed, private)';

function ghHeaders(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token.trim()}`,
    'Content-Type': 'application/json',
  };
}

export function isGistConfigured() {
  return !!(store.settings.gistToken && store.settings.gistToken.trim());
}

/**
 * Search the authenticated user's gists for an existing `bilingualtype-sync.json` gist.
 */
export async function findExistingSyncGist(token) {
  const resp = await fetch(`${GIST_API}?per_page=50`, {
    headers: ghHeaders(token),
  });
  if (!resp.ok) {
    if (resp.status === 401) throw new Error('GitHub Token 无效或已过期 (401)');
    throw new Error(`查询 Gist 列表失败 (HTTP ${resp.status})`);
  }
  const list = await resp.json();
  for (const g of list || []) {
    if (g?.files && g.files[GIST_FILENAME]) {
      return g.id;
    }
  }
  return '';
}

/**
 * Verify Token validity, user login, and auto-detect existing sync gist.
 */
export async function testGistToken(token) {
  const clean = (token || '').trim();
  if (!clean) throw new Error('请先粘贴 GitHub Personal Access Token');

  const resp = await fetch('https://api.github.com/user', {
    headers: ghHeaders(clean),
  });
  if (!resp.ok) {
    if (resp.status === 401) throw new Error('Token 无效或已过期，请检查是否复制完整');
    throw new Error(`GitHub 验证失败 (HTTP ${resp.status})`);
  }
  const user = await resp.json();
  const scopesHeader = resp.headers.get('x-oauth-scopes');
  const existingGistId = await findExistingSyncGist(clean);
  return {
    login: user.login || 'GitHub User',
    scopes: scopesHeader || 'fine-grained',
    existingGistId,
  };
}

async function fetchRemoteGistPayload(token, gistId) {
  const resp = await fetch(`${GIST_API}/${encodeURIComponent(gistId)}`, {
    headers: ghHeaders(token),
  });
  if (resp.status === 404) return { missing: true, payload: null };
  if (!resp.ok) throw new Error(`拉取云端 Gist 失败 (HTTP ${resp.status})`);
  const gist = await resp.json();
  const fileObj = gist?.files?.[GIST_FILENAME];
  if (!fileObj) return { missing: false, payload: null };

  let rawText = fileObj.content || '';
  if (fileObj.truncated && fileObj.raw_url) {
    const r2 = await fetch(fileObj.raw_url);
    if (r2.ok) rawText = await r2.text();
  }
  if (!rawText.trim()) return { missing: false, payload: null };
  return { missing: false, payload: JSON.parse(rawText) };
}

/**
 * Full bidirectional smart-merge sync:
 *   1. Locate or auto-discover Secret Gist
 *   2. Pull & smart-merge remote snapshot into local IndexedDB
 *   3. Push freshly merged snapshot back to Secret Gist
 */
export async function syncWithGist() {
  const token = (store.settings.gistToken || '').trim();
  if (!token) throw new Error('尚未配置 GitHub Gist Token');

  store.setRuntime({ syncStatus: 'syncing', syncMessage: '正在与 GitHub Gist 同步…' });

  try {
    let gistId = (store.settings.gistId || '').trim();
    if (!gistId) {
      gistId = await findExistingSyncGist(token);
    }

    let pulled = null;
    if (gistId) {
      const res = await fetchRemoteGistPayload(token, gistId);
      if (res.missing) {
        gistId = '';
      } else if (res.payload && res.payload.app === 'BilingualType') {
        pulled = await importLearningBackup(res.payload);
        // Refresh vocab cache immediately so UI reflects any synced words
        store.setVocabCache(await getAllVocab());
      }
    }

    // Export freshly merged state and push back
    const mergedSnapshot = await exportLearningBackup(store.settings);
    const body = JSON.stringify({
      description: GIST_DESC,
      public: false,
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(mergedSnapshot),
        },
      },
    });

    const url = gistId ? `${GIST_API}/${encodeURIComponent(gistId)}` : GIST_API;
    const method = gistId ? 'PATCH' : 'POST';
    const pushResp = await fetch(url, {
      method,
      headers: ghHeaders(token),
      body,
    });
    if (!pushResp.ok) {
      const errTxt = await pushResp.text().catch(() => '');
      throw new Error(`推送 Gist 失败 (HTTP ${pushResp.status}): ${errTxt.slice(0, 140)}`);
    }
    const saved = await pushResp.json();
    const finalGistId = saved.id || gistId;
    const now = Date.now();

    store.saveSettings(
      { gistId: finalGistId, lastGistSyncAt: now },
      { silentSync: true },
    );
    store.setRuntime({
      syncStatus: 'synced',
      syncMessage: `已同步 · ${new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
    });

    return {
      gistId: finalGistId,
      pulled,
      pushedCatalog: (mergedSnapshot.catalog || []).length,
      pushedVocab: (mergedSnapshot.vocab || []).length,
    };
  } catch (err) {
    store.setRuntime({ syncStatus: 'error', syncMessage: err.message || '同步失败' });
    throw err;
  }
}
