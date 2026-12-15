/**
 * IndexedDB Storage Layer for BilingualType.
 * Stores books, chapters, binary cover/illustration assets, reading/typing progress,
 * vocabulary notebook entries, typing sessions, and dictionary cache.
 */

const DB_NAME = 'BilingualTypeDB';
const DB_VERSION = 1;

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

// ---------- Books & Chapters & Assets ----------

export async function saveFullBook({ book, chapters, assets = [] }) {
  const db = await openDB();
  const tx = db.transaction(['books', 'chapters', 'assets'], 'readwrite');
  tx.objectStore('books').put(book);
  const chStore = tx.objectStore('chapters');
  for (const ch of chapters) chStore.put(ch);
  const asStore = tx.objectStore('assets');
  for (const as of assets) asStore.put(as);
  await txDone(tx);
  return book;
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

export async function deleteBook(bookId) {
  const db = await openDB();
  const tx = db.transaction(['books', 'chapters', 'assets', 'progress'], 'readwrite');
  tx.objectStore('books').delete(bookId);
  tx.objectStore('progress').delete(bookId);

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
  return putOne('progress', { ...prog, updatedAt: Date.now() });
}

// ---------- Vocabulary ----------

export async function getAllVocab() {
  const list = await getAll('vocab');
  return list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function saveVocabItem(item) {
  return putOne('vocab', item);
}

export async function deleteVocabItem(id) {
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

// ---------- Backup / Restore / Storage Info ----------

export async function exportLearningBackup(settings) {
  const [progress, vocab, sessions] = await Promise.all([
    getAll('progress'),
    getAll('vocab'),
    getAll('sessions'),
  ]);
  return {
    app: 'BilingualType',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    settings: { ...settings, aiApiKey: '' }, // strip secret API key from exported backup by default
    progress,
    vocab,
    sessions,
  };
}

export async function importLearningBackup(payload) {
  if (!payload || payload.app !== 'BilingualType') {
    throw new Error('无效的 BilingualType 存档文件');
  }
  const db = await openDB();
  const tx = db.transaction(['progress', 'vocab', 'sessions'], 'readwrite');
  for (const p of payload.progress || []) tx.objectStore('progress').put(p);
  for (const v of payload.vocab || []) tx.objectStore('vocab').put(v);
  for (const s of payload.sessions || []) tx.objectStore('sessions').put(s);
  await txDone(tx);
  return {
    progressCount: (payload.progress || []).length,
    vocabCount: (payload.vocab || []).length,
    sessionsCount: (payload.sessions || []).length,
  };
}

export async function clearDictCache() {
  const db = await openDB();
  const tx = db.transaction('dictCache', 'readwrite');
  tx.objectStore('dictCache').clear();
  await txDone(tx);
}

export async function getStorageStats() {
  const [books, vocab, sessions, dictCache] = await Promise.all([
    getAll('books'),
    getAll('vocab'),
    getAll('sessions'),
    getAll('dictCache'),
  ]);
  let usageMB = null;
  let quotaMB = null;
  if (navigator.storage && navigator.storage.estimate) {
    try {
      const est = await navigator.storage.estimate();
      usageMB = ((est.usage || 0) / (1024 * 1024)).toFixed(2);
      quotaMB = ((est.quota || 0) / (1024 * 1024)).toFixed(0);
    } catch {}
  }
  return {
    booksCount: books.length,
    vocabCount: vocab.length,
    sessionsCount: sessions.length,
    dictCacheCount: dictCache.length,
    usageMB,
    quotaMB,
  };
}
