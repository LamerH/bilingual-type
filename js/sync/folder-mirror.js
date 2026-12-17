/**
 * Local / Cloud-Drive Folder Auto-Mirror via File System Access API (Chrome / Edge Desktop) — Layer 3.
 *
 * Explicitly manages post-restart permission expiry:
 *  - Never fails silently! When browser restart resets permission to 'prompt', sets
 *    `store.runtime.folderStatus = 'needs-auth'` so the UI surfaces a clear 1-click re-authorize button.
 *  - Mirrors both lightweight learning state (`bilingualtype-state.json`) AND every imported book + images
 *    (`books/<fp>.btbook.json` + `books/<fp>.assets/*`) so clearing browser cache NEVER loses books or progress!
 */

import {
  deleteMeta,
  exportLearningBackup,
  getAllBooks,
  getBook,
  getBookAssets,
  getBookChapters,
  getMeta,
  importLearningBackup,
  saveFullBook,
  setMeta,
} from '../db.js';
import { store } from '../store.js';

const HANDLE_META_KEY = 'mirrorDirHandle';

let cachedHandle = null;

export function isFolderMirrorSupported() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

async function queryRW(handle) {
  if (!handle || !handle.queryPermission) return 'denied';
  try {
    return await handle.queryPermission({ mode: 'readwrite' });
  } catch {
    return 'denied';
  }
}

async function ensureWritePermission(handle) {
  if (!handle) return false;
  const perm = await queryRW(handle);
  if (perm === 'granted') {
    store.setRuntime({ folderStatus: 'granted', folderName: handle.name || '已绑定目录' });
    return true;
  }
  // Browser restarted or revoked permission: surface explicit 1-click re-auth prompt instead of failing silently!
  store.setRuntime({ folderStatus: 'needs-auth', folderName: handle.name || '已绑定目录' });
  return false;
}

/**
 * Inspect saved DirectoryHandle on app boot (non-interactive; safe outside user gesture).
 */
export async function initFolderMirror() {
  if (!isFolderMirrorSupported()) {
    store.setRuntime({ folderStatus: 'unsupported', folderName: '' });
    return 'unsupported';
  }
  try {
    const handle = await getMeta(HANDLE_META_KEY);
    if (!handle) {
      cachedHandle = null;
      store.setRuntime({ folderStatus: 'unlinked', folderName: '' });
      return 'unlinked';
    }
    cachedHandle = handle;
    const perm = await queryRW(handle);
    const status = perm === 'granted' ? 'granted' : 'needs-auth';
    store.setRuntime({ folderStatus: status, folderName: handle.name || '本地镜像目录' });
    return status;
  } catch {
    cachedHandle = null;
    store.setRuntime({ folderStatus: 'unlinked', folderName: '' });
    return 'unlinked';
  }
}

/**
 * Bind a new local or cloud-drive (OneDrive/Baidu/Nutstore) folder inside a user click gesture.
 */
export async function pickMirrorFolder() {
  if (!isFolderMirrorSupported()) {
    throw new Error('当前浏览器不支持 File System Access API（请使用桌面版 Chrome 或 Edge）');
  }
  const handle = await window.showDirectoryPicker({
    id: 'bilingualtype-mirror',
    mode: 'readwrite',
    startIn: 'documents',
  });
  const perm = await handle.requestPermission({ mode: 'readwrite' });
  if (perm !== 'granted') {
    throw new Error('未获得文件夹写入权限');
  }
  cachedHandle = handle;
  await setMeta(HANDLE_META_KEY, handle);
  store.setRuntime({ folderStatus: 'granted', folderName: handle.name || '本地镜像目录' });
  return handle;
}

/**
 * 1-Click re-authorization after browser restart (must be invoked from a click handler).
 */
export async function reauthorizeMirrorFolder() {
  if (!cachedHandle) {
    cachedHandle = await getMeta(HANDLE_META_KEY);
  }
  if (!cachedHandle) {
    return pickMirrorFolder();
  }
  const perm = await cachedHandle.requestPermission({ mode: 'readwrite' });
  if (perm !== 'granted') {
    store.setRuntime({ folderStatus: 'needs-auth', folderName: cachedHandle.name || '本地镜像目录' });
    throw new Error('需要点击浏览器弹窗中的「允许/编辑文件」才能恢复自动镜像');
  }
  store.setRuntime({ folderStatus: 'granted', folderName: cachedHandle.name || '本地镜像目录' });
  return cachedHandle;
}

export async function unlinkMirrorFolder() {
  cachedHandle = null;
  await deleteMeta(HANDLE_META_KEY);
  store.setRuntime({ folderStatus: 'unlinked', folderName: '' });
}

async function writeFileToDir(dirHandle, fileName, content) {
  const fh = await dirHandle.getFileHandle(fileName, { create: true });
  const writable = await fh.createWritable();
  await writable.write(content);
  await writable.close();
}

function safeAssetFile(assetId, mime) {
  const extMap = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg' };
  const ext = extMap[(mime || '').toLowerCase()] || 'bin';
  return `${String(assetId).replace(/[^A-Za-z0-9_.-]/g, '_')}.${ext}`;
}

/**
 * Mirror lightweight learning state JSON into `bilingualtype-state.json`.
 */
export async function mirrorStateToFolder(settings) {
  if (!cachedHandle || !store.settings.folderAutoMirror) return false;
  if (!(await ensureWritePermission(cachedHandle))) return false;
  try {
    const state = await exportLearningBackup(settings);
    await writeFileToDir(cachedHandle, 'bilingualtype-state.json', JSON.stringify(state, null, 2));
    return true;
  } catch (err) {
    console.warn('Folder mirror state failed:', err);
    await ensureWritePermission(cachedHandle);
    return false;
  }
}

/**
 * Mirror a single book (chapters + cover/illustrations) into `books/<bookId>.btbook.json` & `.assets/`.
 */
export async function mirrorBookToFolder(bookId) {
  if (!cachedHandle || !store.settings.folderAutoMirror) return false;
  if (!(await ensureWritePermission(cachedHandle))) return false;
  const book = await getBook(bookId);
  if (!book || book.isDemo || book.id === 'vocab_drill_latest') return false;

  try {
    const booksDir = await cachedHandle.getDirectoryHandle('books', { create: true });
    const [chapters, assets] = await Promise.all([getBookChapters(book.id), getBookAssets(book.id)]);
    const assetManifest = [];

    if (assets.length) {
      const assetsDir = await booksDir.getDirectoryHandle(`${book.id}.assets`, { create: true });
      for (const as of assets) {
        if (!as.blob) continue;
        const fname = safeAssetFile(as.id, as.mime);
        await writeFileToDir(assetsDir, fname, as.blob);
        assetManifest.push({ id: as.id, bookId: book.id, mime: as.mime, fileName: fname });
      }
    }

    await writeFileToDir(
      booksDir,
      `${book.id}.btbook.json`,
      JSON.stringify({ book, chapters, assets: assetManifest }),
    );
    return true;
  } catch (err) {
    console.warn('Folder mirror book failed:', err);
    await ensureWritePermission(cachedHandle);
    return false;
  }
}

/**
 * Mirror state + all local non-demo books into the bound folder.
 */
export async function mirrorAllToFolder(settings, onProgress = () => {}) {
  if (!cachedHandle) throw new Error('尚未绑定本地镜像目录');
  if (!(await ensureWritePermission(cachedHandle))) {
    throw new Error('目录写入权限已过期，请点击「重新授权」');
  }
  onProgress(10, '正在镜像进度、生词与统计…');
  await mirrorStateToFolder(settings);

  const books = (await getAllBooks()).filter((b) => !b.isDemo && b.id !== 'vocab_drill_latest');
  for (let i = 0; i < books.length; i++) {
    onProgress(20 + Math.round(((i + 1) / Math.max(1, books.length)) * 80), `正在镜像书籍 (${i + 1}/${books.length}): ${books[i].title.slice(0, 22)}…`);
    await mirrorBookToFolder(books[i].id);
  }
  onProgress(100, `镜像完成（共 ${books.length} 本书）`);
  return { booksMirrored: books.length };
}

/**
 * Restore progress, vocab, stats AND all mirrored books (+ covers/illustrations) from a folder!
 */
export async function restoreFromMirrorFolder(onProgress = () => {}) {
  let handle = cachedHandle;
  if (!handle) {
    handle = await pickMirrorFolder();
  } else if (!(await ensureWritePermission(handle))) {
    handle = await reauthorizeMirrorFolder();
  }

  let mergeRes = { progressCount: 0, vocabCount: 0, sessionsCount: 0, settings: null };

  // 1. Read bilingualtype-state.json if present
  try {
    onProgress(20, '正在读取目录中的学习存档…');
    const stateFh = await handle.getFileHandle('bilingualtype-state.json');
    const stateFile = await stateFh.getFile();
    const statePayload = JSON.parse(await stateFile.text());
    const m = await importLearningBackup(statePayload);
    mergeRes = { ...m, settings: statePayload.settings || null };
  } catch {}

  // 2. Scan books/*.btbook.json + assets
  let booksRestored = 0;
  try {
    const booksDir = await handle.getDirectoryHandle('books');
    const bookFiles = [];
    for await (const [name, entry] of booksDir.entries()) {
      if (entry.kind === 'file' && name.endsWith('.btbook.json')) {
        bookFiles.push({ name, handle: entry });
      }
    }

    for (let i = 0; i < bookFiles.length; i++) {
      onProgress(35 + Math.round(((i + 1) / Math.max(1, bookFiles.length)) * 60), `正在恢复书籍 (${i + 1}/${bookFiles.length})…`);
      const file = await bookFiles[i].handle.getFile();
      const parsed = JSON.parse(await file.text());
      if (!parsed?.book?.id || !parsed.chapters) continue;

      const assets = [];
      if (parsed.assets?.length) {
        try {
          const assetsDir = await booksDir.getDirectoryHandle(`${parsed.book.id}.assets`);
          for (const am of parsed.assets) {
            try {
              const afh = await assetsDir.getFileHandle(am.fileName);
              const afile = await afh.getFile();
              assets.push({
                id: am.id,
                bookId: parsed.book.id,
                mime: am.mime || afile.type,
                blob: new Blob([await afile.arrayBuffer()], { type: am.mime || afile.type }),
              });
            } catch {}
          }
        } catch {}
      }

      await saveFullBook({ book: parsed.book, chapters: parsed.chapters, assets });
      booksRestored++;
    }
  } catch {}

  onProgress(100, '从目录恢复完成！');
  return { ...mergeRes, booksRestored };
}
