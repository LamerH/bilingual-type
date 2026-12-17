/**
 * Full Portable Library Backup (.btbackup.zip) — Layer 4.
 * Packs ALL imported books (chapters + cover & illustration images) alongside progress,
 * vocabulary, stats, and settings (stripped of API keys/tokens) into a single standard ZIP file.
 */

import {
  exportLearningBackup,
  getAllBooks,
  getBookAssets,
  getBookChapters,
  importLearningBackup,
  saveFullBook,
} from '../db.js';
import { readZip, writeZip } from '../epub/zip.js';

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8');

function mimeToExt(mime) {
  const map = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
  };
  return map[(mime || '').toLowerCase()] || 'bin';
}

function safeAssetFilename(assetId, mime) {
  const safe = String(assetId).replace(/[^A-Za-z0-9_.-]/g, '_');
  return `${safe}.${mimeToExt(mime)}`;
}

/**
 * Export full library (learning state + all non-demo imported books & images) into a ZIP Blob.
 */
export async function exportFullLibraryZip(settings, onProgress = () => {}) {
  onProgress(10, '正在整理进度、生词本与统计数据…');
  const files = new Map();
  const state = await exportLearningBackup(settings);
  files.set('state.json', enc.encode(JSON.stringify(state)));

  const books = (await getAllBooks()).filter((b) => !b.isDemo && b.id !== 'vocab_drill_latest');

  for (let i = 0; i < books.length; i++) {
    const b = books[i];
    const pct = 20 + Math.round((i / Math.max(1, books.length)) * 65);
    onProgress(pct, `正在打包书籍 (${i + 1}/${books.length}): ${b.title.slice(0, 24)}…`);

    const [chapters, assets] = await Promise.all([getBookChapters(b.id), getBookAssets(b.id)]);
    const assetManifest = [];
    for (const as of assets) {
      if (!as.blob) continue;
      const fname = safeAssetFilename(as.id, as.mime);
      const path = `assets/${fname}`;
      const bytes = new Uint8Array(await as.blob.arrayBuffer());
      files.set(path, bytes);
      assetManifest.push({ id: as.id, bookId: as.bookId, mime: as.mime, path });
    }
    files.set(
      `books/${b.id}.json`,
      enc.encode(JSON.stringify({ book: b, chapters, assets: assetManifest })),
    );
  }

  onProgress(92, '正在压缩生成 .btbackup.zip 便携包…');
  const zipBytes = await writeZip(files);
  onProgress(100, '打包完成！');
  return {
    blob: new Blob([zipBytes], { type: 'application/zip' }),
    booksCount: books.length,
    sizeMB: (zipBytes.length / (1024 * 1024)).toFixed(2),
  };
}

/**
 * Import & smart-merge a `.btbackup.zip` archive into local IndexedDB.
 */
export async function importFullLibraryZip(arrayBuffer, onProgress = () => {}) {
  onProgress(15, '正在解压 .btbackup.zip 备份包…');
  const files = await readZip(arrayBuffer);

  const stateBytes = files.get('state.json');
  if (!stateBytes) throw new Error('无效的 .btbackup.zip 备份包（缺少 state.json）');
  const statePayload = JSON.parse(dec.decode(stateBytes));

  onProgress(35, '正在智能合并进度、生词本与统计记录…');
  const mergeRes = await importLearningBackup(statePayload);

  const bookEntries = [...files.keys()].filter((k) => k.startsWith('books/') && k.endsWith('.json'));
  let booksRestored = 0;

  for (let i = 0; i < bookEntries.length; i++) {
    const key = bookEntries[i];
    const pct = 45 + Math.round((i / Math.max(1, bookEntries.length)) * 50);
    onProgress(pct, `正在恢复书籍 (${i + 1}/${bookEntries.length})…`);
    const parsed = JSON.parse(dec.decode(files.get(key)));
    if (!parsed?.book?.id || !parsed.chapters) continue;

    const assets = [];
    for (const am of parsed.assets || []) {
      const raw = files.get(am.path);
      if (raw) {
        assets.push({
          id: am.id,
          bookId: parsed.book.id,
          mime: am.mime,
          blob: new Blob([raw], { type: am.mime }),
        });
      }
    }
    await saveFullBook({ book: parsed.book, chapters: parsed.chapters, assets });
    booksRestored++;
  }

  onProgress(100, '全量恢复完成！');
  return {
    ...mergeRes,
    booksRestored,
    settings: statePayload.settings || null,
  };
}
