/**
 * IndexedDB Storage Layer for BilingualType (v1.1 — DB Version 2).
 *
 * Stores:
 *  - books, chapters, assets (covers/illustrations)
 *  - progress (indexed by deterministic fingerprint bookId + absolute chapterParaIndex)
 *  - vocab (with soft-delete tombstones in `meta` so multi-device sync never resurrects deleted terms)
 *  - sessions (WPM/acc/errorKeys)
 *  - dictCache
 *  - catalog (lightweight ghost-book entries synced across devices so remote books show up for 1-click re-link)
 *  - meta (persistent DirectoryHandle for File System Access API, tombstones, sync timestamps)
 *
 * Also implements synchronous localStorage hot-backup recovery for zero-loss pagehide/F5 durability
 * and deterministic multi-device smart merge!
 */

import { computeBookFingerprint } from './sync/fingerprint.js';
import { stripSecretSettings } from './store.js';

const DB_NAME = 'BilingualTypeDB';
const DB_VERSION = 2;
const HOT_BACKUP_KEY = 'bilingualtype_hotbackup_v1';

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = ev.target.result;
      if (!db.objectStoreNames.contains('books')) {
        const s = db.createObjectStore('books', { keyPath: 'id' });
        s.createIndex('lastOpenedAt', 'lastOpenedAt');
      }
      if (!db.objectStoreNames.contains('chapters')) {
        const s = db.createObjectStore('chapters', { keyPath: 'id' });
        s.createIndex('bookId', 'bookId');
      }
      if (!db.objectStoreNames.contains('assets')) {
        const s = db.createObjectStore('assets', { keyPath: 'id' });
        s.createIndex('bookId', 'bookId');
      }
      if (!db.objectStoreNames.contains('progress')) {
        db.createObjectStore('progress', { keyPath: 'bookId' });
      }
      if (!db.objectStoreNames.contains('vocab')) {
        const s = db.createObjectStore('vocab', { keyPath: 'id' });
        s.createIndex('normalized', 'normalized');
        s.createIndex('bookId', 'bookId');
        s.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains('sessions')) {
        const s = db.createObjectStore('sessions', { keyPath: 'id' });
        s.createIndex('date', 'date');
        s.createIndex('bookId', 'bookId');
      }
      if (!db.objectStoreNames.contains('dictCache')) {
        db.createObjectStore('dictCache', { keyPath: 'key' });
      }
      // v1.1 stores
      if (!db.objectStoreNames.contains('catalog')) {
        db.createObjectStore('catalog', { keyPath: 'bookId' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

async function getAll(storeName) {
  const db = await openDB();
  const tx = db.transaction(storeName, 'readonly');
  return reqToPromise(tx.objectStore(storeName).getAll());
}

async function getByKey(storeName, key) {
  const db = await openDB();
  const tx = db.transaction(storeName, 'readonly');
  return reqToPromise(tx.objectStore(storeName).get(key));
}

async function putOne(storeName, value) {
  const db = await openDB();
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).put(value);
  await txDone(tx);
  return value;
}

async function deleteByKey(storeName, key) {
  const db = await openDB();
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).delete(key);
  await txDone(tx);
}

// ---------- Persistent Storage Protection ----------

export async function requestPersistentStorage() {
  if (!navigator.storage || !navigator.storage.persisted) return null;
  try {
    const already = await navigator.storage.persisted();
    if (already) return true;
    if (navigator.storage.persist) {
      return await navigator.storage.persist();
    }
    return false;
  } catch {
    return null;
  }
}

// ---------- Meta & Tombstones ----------

export async function getMeta(key) {
  const rec = await getByKey('meta', key);
  return rec ? rec.value : null;
}

export async function setMeta(key, value) {
  return putOne('meta', { key, value, updatedAt: Date.now() });
}

export async function deleteMeta(key) {
  return deleteByKey('meta', key);
}

export async function getDeletedVocabMap() {
  return (await getMeta('deletedVocab')) || {};
}

// ---------- Catalog (for Ghost Book Re-link across devices) ----------

export function buildCatalogEntry(book) {
  return {
    bookId: book.id,
    fingerprint: book.fingerprint || book.id,
    title: book.title,
    author: book.author || '',
    language: book.language || 'en',
    transLanguage: book.transLanguage || '',
    isBilingual: !!book.isBilingual,
    bilingualFormat: book.bilingualFormat || 'monolingual',
    totalWords: book.totalWords || 0,
    totalChars: book.totalChars || 0,
    chapterCount: book.chapterCount || 0,
    sourceFileName: book.sourceFileName || '',
    isDemo: !!book.isDemo,
    isInlineSyncable: !!book.isInlineSyncable,
    updatedAt: book.lastOpenedAt || book.createdAt || Date.now(),
  };
}

export async function getAllCatalog() {
  return getAll('catalog');
}

export async function deleteCatalogEntry(bookId) {
  return deleteByKey('catalog', bookId);
}

// ---------- Books & Chapters & Assets ----------

export async function saveFullBook({ book, chapters, assets = [] }) {
  const db = await openDB();
  const tx = db.transaction(['books', 'chapters', 'assets', 'catalog'], 'readwrite');
  const normBook = { ...book, fingerprint: book.fingerprint || book.id };
  tx.objectStore('books').put(normBook);
  const chStore = tx.objectStore('chapters');
  for (const ch of chapters) chStore.put(ch);
  const asStore = tx.objectStore('assets');
  for (const as of assets) asStore.put(as);
  if (!normBook.isDemo) {
    tx.objectStore('catalog').put(buildCatalogEntry(normBook));
  }
  await txDone(tx);
  return normBook;
}

export async function getAllBooks() {
  const list = await getAll('books');
  return list.sort((a, b) => (b.lastOpenedAt || b.createdAt || 0) - (a.lastOpenedAt || a.createdAt || 0));
}

export async function getBook(bookId) {
  return getByKey('books', bookId);
}

export async function updateBook(book) {
  return putOne('books', book);
}

export async function getBookChapters(bookId) {
  const db = await openDB();
  const tx = db.transaction('chapters', 'readonly');
  const idx = tx.objectStore('chapters').index('bookId');
  const list = await reqToPromise(idx.getAll(bookId));
  return list.sort((a, b) => a.index - b.index);
}

export async function getChapter(bookId, chapterIndex) {
  return getByKey('chapters', `${bookId}::${chapterIndex}`);
}

export async function getBookAssets(bookId) {
  const db = await openDB();
  const tx = db.transaction('assets', 'readonly');
  return reqToPromise(tx.objectStore('assets').index('bookId').getAll(bookId));
}

export async function getAsset(assetId) {
  if (!assetId) return null;
  return getByKey('assets', assetId);
}

const objectUrlCache = new Map();

export async function getAssetUrl(assetId) {
  if (!assetId) return null;
  if (objectUrlCache.has(assetId)) return objectUrlCache.get(assetId);
  const rec = await getAsset(assetId);
  if (!rec || !rec.blob) return null;
  const url = URL.createObjectURL(rec.blob);
  objectUrlCache.set(assetId, url);
  return url;
}

export async function deleteBook(bookId, { keepProgress = false } = {}) {
  const db = await openDB();
  const stores = keepProgress
    ? ['books', 'chapters', 'assets']
    : ['books', 'chapters', 'assets', 'progress', 'catalog'];
  const tx = db.transaction(stores, 'readwrite');
  tx.objectStore('books').delete(bookId);
  if (!keepProgress) {
    tx.objectStore('progress').delete(bookId);
    tx.objectStore('catalog').delete(bookId);
  }

  const delByIndex = (storeName) => new Promise((resolve, reject) => {
    const store = tx.objectStore(storeName);
    const req = store.index('bookId').openCursor(IDBKeyRange.only(bookId));
    req.onsuccess = (e) => {
      const cursor = e.target.result;
      if (cursor) {
        if (storeName === 'assets') {
          const cached = objectUrlCache.get(cursor.value.id);
          if (cached) {
            URL.revokeObjectURL(cached);
            objectUrlCache.delete(cursor.value.id);
          }
        }
        cursor.delete();
        cursor.continue();
      } else {
        resolve();
      }
    };
    req.onerror = () => reject(req.error);
  });

  await delByIndex('chapters');
  await delByIndex('assets');
  await txDone(tx);
}

// ---------- Legacy v1.0 Random BookID -> Deterministic Fingerprint Migration ----------

export async function migrateLegacyBookFingerprints() {
  const books = await getAllBooks();
  let migrated = 0;
  for (const b of books) {
    if (b.isDemo || b.id === 'vocab_drill_latest' || (b.id && b.id.startsWith('fp_'))) {
      if (!b.isDemo && !b.fingerprint) {
        await updateBook({ ...b, fingerprint: b.id });
      }
      continue;
    }
    const chapters = await getBookChapters(b.id);
    if (!chapters.length) continue;
    const fp = await computeBookFingerprint({ title: b.title, author: b.author, chapters });
    if (fp === b.id) continue;

    // Move book, chapters, assets, progress, vocab, sessions to deterministic `fp`
    const existingFpBook = await getBook(fp);
    if (existingFpBook) continue;

    const oldId = b.id;
    const assets = await getBookAssets(oldId);
    const newChapters = chapters.map((ch) => ({ ...ch, id: `${fp}::${ch.index}`, bookId: fp }));
    const idMap = new Map();
    const newAssets = assets.map((as, idx) => {
      const nid = `${fp}::img_${idx}`;
      idMap.set(as.id, nid);
      return { ...as, id: nid, bookId: fp };
    });
    for (const ch of newChapters) {
      for (const p of ch.paragraphs || []) {
        if (p.images?.length) p.images = p.images.map((x) => idMap.get(x) || x);
        if (p.trailingImages?.length) p.trailingImages = p.trailingImages.map((x) => idMap.get(x) || x);
      }
    }
    const newBook = {
      ...b,
      id: fp,
      fingerprint: fp,
      coverAssetId: b.coverAssetId ? (idMap.get(b.coverAssetId) || b.coverAssetId) : null,
    };
    await saveFullBook({ book: newBook, chapters: newChapters, assets: newAssets });

    const oldProg = await getProgress(oldId);
    if (oldProg) await saveProgress({ ...oldProg, bookId: fp });

    const allVocab = await getAllVocab();
    for (const v of allVocab) {
      if (v.bookId === oldId) await saveVocabItem({ ...v, bookId: fp });
    }
    const allSessions = await getAllSessions();
    for (const s of allSessions) {
      if (s.bookId === oldId) await addSession({ ...s, bookId: fp });
    }
    await deleteBook(oldId, { keepProgress: false });
    migrated++;
  }
  return migrated;
}

// ---------- Synchronous Hot-Backup (Zero-Loss on F5 / Tab Close) ----------

export function writeHotBackupSync({ progress = null, session = null } = {}) {
  try {
    const existing = JSON.parse(localStorage.getItem(HOT_BACKUP_KEY) || '{}');
    const next = {
      progress: progress || existing.progress || null,
      sessions: [...(existing.sessions || [])],
      savedAt: Date.now(),
    };
    if (session && !next.sessions.some((s) => s.id === session.id)) {
      next.sessions.push(session);
    }
    localStorage.setItem(HOT_BACKUP_KEY, JSON.stringify(next));
  } catch {}
}

export function clearHotBackupSync() {
  try { localStorage.removeItem(HOT_BACKUP_KEY); } catch {}
}

export async function recoverHotBackup() {
  let raw = null;
  try { raw = localStorage.getItem(HOT_BACKUP_KEY); } catch {}
  if (!raw) return false;
  try {
    const data = JSON.parse(raw);
    let recovered = false;
    if (data.progress?.bookId) {
      const cur = await getProgress(data.progress.bookId);
      const merged = mergeProgressRecords(cur, data.progress);
      if (merged) {
        await saveProgress(merged);
        recovered = true;
      }
    }
    for (const ses of data.sessions || []) {
      if (ses?.id) {
        await addSession(ses);
        recovered = true;
      }
    }
    localStorage.removeItem(HOT_BACKUP_KEY);
    return recovered;
  } catch {
    localStorage.removeItem(HOT_BACKUP_KEY);
    return false;
  }
}

// ---------- Progress ----------

export async function getProgress(bookId) {
  return getByKey('progress', bookId);
}

export async function getAllProgress() {
  const all = await getAll('progress');
  const map = new Map();
  for (const p of all) map.set(p.bookId, p);
  return map;
}

export async function saveProgress(prog) {
  return putOne('progress', { ...prog, updatedAt: prog.updatedAt || Date.now() });
}

// ---------- Vocabulary (with Tombstone Support for Multi-Device Sync) ----------

export async function getAllVocab() {
  const list = await getAll('vocab');
  return list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function saveVocabItem(item) {
  // Remove tombstone if user re-adds a previously deleted term
  const norm = (item.normalized || item.term || '').toLowerCase();
  if (norm) {
    const tomb = await getDeletedVocabMap();
    if (tomb[norm]) {
      delete tomb[norm];
      await setMeta('deletedVocab', tomb);
    }
  }
  return putOne('vocab', item);
}

export async function deleteVocabItem(id) {
  const existing = await getByKey('vocab', id);
  if (existing) {
    const norm = (existing.normalized || existing.term || '').toLowerCase();
    if (norm) {
      const tomb = await getDeletedVocabMap();
      tomb[norm] = Date.now();
      await setMeta('deletedVocab', tomb);
    }
  }
  return deleteByKey('vocab', id);
}

export async function findVocabByTerm(normalized) {
  const db = await openDB();
  const tx = db.transaction('vocab', 'readonly');
  const list = await reqToPromise(tx.objectStore('vocab').index('normalized').getAll(normalized.toLowerCase()));
  return list[0] || null;
}

// ---------- Typing Sessions & Stats ----------

export async function addSession(session) {
  return putOne('sessions', session);
}

export async function getAllSessions() {
  const list = await getAll('sessions');
  return list.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
}

// ---------- Dictionary Cache ----------

export async function getDictCache(key) {
  return getByKey('dictCache', key);
}

export async function putDictCache(key, data) {
  return putOne('dictCache', { key, data, updatedAt: Date.now() });
}

export async function clearDictCache() {
  const db = await openDB();
  const tx = db.transaction('dictCache', 'readwrite');
  tx.objectStore('dictCache').clear();
  await txDone(tx);
}

// ---------- Smart Multi-Device Merge Engine ----------

export function mergeCollectionsStates(localRaw, remoteRaw) {
  const local = localRaw && typeof localRaw === 'object' ? localRaw : { items: [], deleted: {} };
  const remote = remoteRaw && typeof remoteRaw === 'object' ? remoteRaw : { items: [], deleted: {} };

  const mergedDeleted = { ...(local.deleted || {}) };
  for (const [id, ts] of Object.entries(remote.deleted || {})) {
    mergedDeleted[id] = Math.max(mergedDeleted[id] || 0, Number(ts) || 0);
  }

  const byId = new Map();
  for (const c of local.items || []) {
    if (c?.id) byId.set(c.id, { ...c, bookIds: [...(c.bookIds || [])] });
  }
  for (const rc of remote.items || []) {
    if (!rc?.id) continue;
    const delTs = mergedDeleted[rc.id] || 0;
    const rTs = rc.updatedAt || rc.createdAt || 0;
    if (delTs > rTs) continue;
    const lc = byId.get(rc.id);
    if (!lc) {
      byId.set(rc.id, { ...rc, bookIds: [...(rc.bookIds || [])] });
    } else {
      const lTs = lc.updatedAt || lc.createdAt || 0;
      const newer = rTs >= lTs ? rc : lc;
      byId.set(rc.id, {
        ...newer,
        bookIds: [...new Set(newer.bookIds || [])],
        updatedAt: Math.max(lTs, rTs),
      });
    }
  }

  for (const [id, c] of [...byId.entries()]) {
    const delTs = mergedDeleted[id] || 0;
    if (delTs > (c.updatedAt || c.createdAt || 0)) byId.delete(id);
  }

  const items = [...byId.values()].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  return { items, deleted: mergedDeleted };
}

export function mergeProgressRecords(local, remote) {
  if (!local) return remote || null;
  if (!remote) return local;

  const newer = (remote.updatedAt || 0) >= (local.updatedAt || 0) ? remote : local;
  const completedChapters = {
    ...(local.completedChapters || {}),
    ...(remote.completedChapters || {}),
  };

  const chapterProgress = {};
  const allKeys = new Set([
    ...Object.keys(local.chapterProgress || {}),
    ...Object.keys(remote.chapterProgress || {}),
  ]);
  for (const k of allKeys) {
    const lp = local.chapterProgress?.[k];
    const rp = remote.chapterProgress?.[k];
    if (!lp) chapterProgress[k] = rp;
    else if (!rp) chapterProgress[k] = lp;
    else {
      // Keep whichever chapter progress has advanced further (or newer if equal)
      const lScore = (lp.doneChars || 0) + (lp.pageCompleted ? 1 : 0);
      const rScore = (rp.doneChars || 0) + (rp.pageCompleted ? 1 : 0);
      if (rScore > lScore) chapterProgress[k] = rp;
      else if (lScore > rScore) chapterProgress[k] = lp;
      else chapterProgress[k] = (remote.updatedAt || 0) >= (local.updatedAt || 0) ? rp : lp;
    }
  }

  return {
    bookId: newer.bookId,
    chapterIndex: newer.chapterIndex || 0,
    pageIndex: newer.pageIndex || 0,
    chapterParaIndex: newer.chapterParaIndex ?? null,
    paraIndex: newer.paraIndex || 0,
    charIndex: newer.charIndex || 0,
    completedChapters,
    chapterProgress,
    updatedAt: Math.max(local.updatedAt || 0, remote.updatedAt || 0),
  };
}

/**
 * Build a complete lightweight learning snapshot (for JSON export, Gist sync, and local mirror state).
 * Includes small pasted/text books inline (<120KB) + lightweight catalog metadata for large EPUBs.
 */
export async function exportLearningBackup(settings) {
  const [books, progress, vocab, sessions, catalog, deletedVocab, collections] = await Promise.all([
    getAllBooks(),
    getAll('progress'),
    getAll('vocab'),
    getAll('sessions'),
    getAll('catalog'),
    getDeletedVocabMap(),
    getMeta('collections'),
  ]);

  // Keep catalog up-to-date with all local non-demo books
  const catalogMap = new Map();
  for (const c of catalog) catalogMap.set(c.bookId, c);
  const inlineBooks = [];
  for (const b of books) {
    if (b.isDemo || b.id === 'vocab_drill_latest') continue;
    catalogMap.set(b.id, buildCatalogEntry(b));
    if (b.isInlineSyncable && (b.totalChars || 0) <= 60000) {
      const chapters = await getBookChapters(b.id);
      inlineBooks.push({ book: b, chapters });
    }
  }

  return {
    app: 'BilingualType',
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    settings: stripSecretSettings(settings || {}),
    progress,
    vocab,
    deletedVocab,
    sessions,
    catalog: [...catalogMap.values()],
    collections: collections || { items: [], deleted: {} },
    inlineBooks,
  };
}

/**
 * Smart-merge an imported or remote learning snapshot into IndexedDB (never blindly overwrites newer local progress!).
 */
export async function importLearningBackup(payload) {
  if (!payload || payload.app !== 'BilingualType') {
    throw new Error('无效的 BilingualType 存档文件');
  }

  const [localProgressList, localVocabList, localDeleted, localCatalogList, localBooks, localCollections] = await Promise.all([
    getAll('progress'),
    getAll('vocab'),
    getDeletedVocabMap(),
    getAll('catalog'),
    getAllBooks(),
    getMeta('collections'),
  ]);

  // 1. Merge deletedVocab tombstones
  const mergedDeleted = { ...localDeleted };
  for (const [norm, ts] of Object.entries(payload.deletedVocab || {})) {
    mergedDeleted[norm] = Math.max(mergedDeleted[norm] || 0, Number(ts) || 0);
  }

  // 2. Merge progress per bookId
  const localProgMap = new Map(localProgressList.map((p) => [p.bookId, p]));
  const mergedProgress = [];
  for (const rp of payload.progress || []) {
    if (!rp?.bookId) continue;
    mergedProgress.push(mergeProgressRecords(localProgMap.get(rp.bookId), rp));
  }

  // 3. Merge vocab by normalized term, respecting tombstones
  const vocabByNorm = new Map();
  for (const v of localVocabList) {
    const k = (v.normalized || v.term || '').toLowerCase();
    if (k) vocabByNorm.set(k, v);
  }
  const toDeleteVocabIds = [];
  for (const rv of payload.vocab || []) {
    const k = (rv.normalized || rv.term || '').toLowerCase();
    if (!k) continue;
    const delTs = mergedDeleted[k] || 0;
    const rTs = rv.updatedAt || rv.createdAt || 0;
    if (delTs > rTs) continue; // deleted more recently than remote entry
    const lv = vocabByNorm.get(k);
    if (!lv || rTs > (lv.updatedAt || lv.createdAt || 0)) {
      vocabByNorm.set(k, rv);
    }
  }
  // Also prune local items deleted more recently on remote
  for (const [k, lv] of vocabByNorm.entries()) {
    const delTs = mergedDeleted[k] || 0;
    if (delTs > (lv.updatedAt || lv.createdAt || 0)) {
      toDeleteVocabIds.push(lv.id);
      vocabByNorm.delete(k);
    }
  }

  // 4. Merge catalog entries
  const catalogMap = new Map(localCatalogList.map((c) => [c.bookId, c]));
  for (const rc of payload.catalog || []) {
    if (!rc?.bookId) continue;
    const lc = catalogMap.get(rc.bookId);
    if (!lc || (rc.updatedAt || 0) >= (lc.updatedAt || 0)) {
      catalogMap.set(rc.bookId, rc);
    }
  }

  // 4b. Merge folder / series collections (with soft-delete tombstones)
  const mergedCollections = payload.collections
    ? mergeCollectionsStates(localCollections, payload.collections)
    : (localCollections || { items: [], deleted: {} });

  const db = await openDB();
  const tx = db.transaction(['progress', 'vocab', 'sessions', 'catalog', 'meta'], 'readwrite');
  for (const p of mergedProgress) tx.objectStore('progress').put(p);
  for (const id of toDeleteVocabIds) tx.objectStore('vocab').delete(id);
  for (const v of vocabByNorm.values()) tx.objectStore('vocab').put(v);
  for (const s of payload.sessions || []) {
    if (s?.id) tx.objectStore('sessions').put(s);
  }
  for (const c of catalogMap.values()) tx.objectStore('catalog').put(c);
  tx.objectStore('meta').put({ key: 'deletedVocab', value: mergedDeleted, updatedAt: Date.now() });
  tx.objectStore('meta').put({ key: 'collections', value: mergedCollections, updatedAt: Date.now() });
  await txDone(tx);

  // 5. Restore inline small pasted books if not already present locally
  const localBookIds = new Set(localBooks.map((b) => b.id));
  let inlineRestored = 0;
  for (const ib of payload.inlineBooks || []) {
    if (ib?.book?.id && !localBookIds.has(ib.book.id) && ib.chapters?.length) {
      await saveFullBook({ book: ib.book, chapters: ib.chapters, assets: [] });
      inlineRestored++;
    }
  }

  return {
    progressCount: mergedProgress.length,
    vocabCount: vocabByNorm.size,
    sessionsCount: (payload.sessions || []).length,
    catalogCount: catalogMap.size,
    collectionsCount: (mergedCollections.items || []).length,
    inlineRestored,
  };
}

export async function getStorageStats() {
  const [books, vocab, sessions, dictCache, catalog] = await Promise.all([
    getAll('books'),
    getAll('vocab'),
    getAll('sessions'),
    getAll('dictCache'),
    getAll('catalog'),
  ]);
  let usageMB = null;
  let quotaMB = null;
  let persisted = null;
  if (navigator.storage) {
    if (navigator.storage.estimate) {
      try {
        const est = await navigator.storage.estimate();
        usageMB = ((est.usage || 0) / (1024 * 1024)).toFixed(2);
        quotaMB = ((est.quota || 0) / (1024 * 1024)).toFixed(0);
      } catch {}
    }
    if (navigator.storage.persisted) {
      try { persisted = await navigator.storage.persisted(); } catch {}
    }
  }
  return {
    booksCount: books.length,
    catalogCount: catalog.length,
    vocabCount: vocab.length,
    sessionsCount: sessions.length,
    dictCacheCount: dictCache.length,
    usageMB,
    quotaMB,
    persisted,
  };
}
