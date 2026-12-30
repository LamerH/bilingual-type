/**
 * Bookshelf Folders / Series Collections Manager (v1.3.0).
 *
 * Persisted in IndexedDB `meta` store (`key: 'collections'`) using deterministic bookIds/fingerprints,
 * so existing books and progress remain 100% untouched while folder structure automatically syncs
 * across GitHub Secret Gist, Local Folder Mirror, light JSON, and full .btbackup.zip backups!
 */

import { getMeta, setMeta } from './db.js';
import { escapeHtml, openModal, showToast, uid } from './utils.js';

const META_KEY = 'collections';

export const COLLECTION_COLORS = [
  '#2dd4bf', // teal
  '#38bdf8', // sky
  '#a78bfa', // violet
  '#f59e0b', // amber
  '#fb7185', // rose
  '#4ade80', // emerald
];

function emptyState() {
  return { items: [], deleted: {} };
}

export async function getCollectionsState() {
  const raw = await getMeta(META_KEY);
  if (!raw || typeof raw !== 'object') return emptyState();
  return {
    items: Array.isArray(raw.items) ? raw.items : [],
    deleted: raw.deleted && typeof raw.deleted === 'object' ? raw.deleted : {},
  };
}

export async function saveCollectionsState(state, { silentSync = false } = {}) {
  const clean = {
    items: Array.isArray(state?.items) ? state.items : [],
    deleted: state?.deleted && typeof state.deleted === 'object' ? state.deleted : {},
  };
  await setMeta(META_KEY, clean);
  if (!silentSync) {
    window.dispatchEvent(new CustomEvent('bt-data-changed', { detail: { kind: 'collections' } }));
  }
  return clean;
}

export async function getCollections() {
  const st = await getCollectionsState();
  return st.items;
}

export async function getBookCollection(bookId) {
  const items = await getCollections();
  return items.find((c) => (c.bookIds || []).includes(bookId)) || null;
}

export async function createCollection({ name, color = COLLECTION_COLORS[0], bookIds = [] }) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('请输入文件夹 / 合集名称');
  const st = await getCollectionsState();
  const now = Date.now();
  const id = uid('col');
  const uniqueIds = [...new Set(bookIds.filter(Boolean))];

  // Single-folder membership: remove selected books from any previous folder cleanly
  if (uniqueIds.length) {
    const moveSet = new Set(uniqueIds);
    for (const c of st.items) {
      if (c.bookIds?.some((bid) => moveSet.has(bid))) {
        c.bookIds = c.bookIds.filter((bid) => !moveSet.has(bid));
        c.updatedAt = now;
      }
    }
  }

  const col = {
    id,
    name: cleanName,
    color: color || COLLECTION_COLORS[st.items.length % COLLECTION_COLORS.length],
    bookIds: uniqueIds,
    createdAt: now,
    updatedAt: now,
  };
  st.items.push(col);
  if (st.deleted[id]) delete st.deleted[id];
  await saveCollectionsState(st);
  return col;
}

export async function updateCollection(id, { name, color, bookIds }) {
  const st = await getCollectionsState();
  const col = st.items.find((c) => c.id === id);
  if (!col) throw new Error('找不到该文件夹');
  const now = Date.now();

  if (name !== undefined) {
    const clean = String(name || '').trim();
    if (!clean) throw new Error('文件夹名称不能为空');
    col.name = clean;
  }
  if (color !== undefined) col.color = color;
  if (Array.isArray(bookIds)) {
    const uniqueIds = [...new Set(bookIds.filter(Boolean))];
    const moveSet = new Set(uniqueIds);
    for (const other of st.items) {
      if (other.id !== id && other.bookIds?.some((bid) => moveSet.has(bid))) {
        other.bookIds = other.bookIds.filter((bid) => !moveSet.has(bid));
        other.updatedAt = now;
      }
    }
    col.bookIds = uniqueIds;
  }
  col.updatedAt = now;
  await saveCollectionsState(st);
  return col;
}

export async function deleteCollection(id) {
  const st = await getCollectionsState();
  st.items = st.items.filter((c) => c.id !== id);
  st.deleted[id] = Date.now();
  await saveCollectionsState(st);
}

/**
 * Assign one or more books to a folder (pass targetColId = '' to move out to uncategorized).
 */
export async function assignBooksToCollection(bookIds, targetColId = '') {
  const ids = [...new Set((Array.isArray(bookIds) ? bookIds : [bookIds]).filter(Boolean))];
  if (!ids.length) return;
  const st = await getCollectionsState();
  const now = Date.now();
  const idSet = new Set(ids);

  for (const c of st.items) {
    if (c.id === targetColId) {
      const merged = [...(c.bookIds || [])];
      for (const bid of ids) {
        if (!merged.includes(bid)) merged.push(bid);
      }
      c.bookIds = merged;
      c.updatedAt = now;
    } else if (c.bookIds?.some((bid) => idSet.has(bid))) {
      c.bookIds = c.bookIds.filter((bid) => !idSet.has(bid));
      c.updatedAt = now;
    }
  }
  await saveCollectionsState(st);
}

/**
 * Smart multi-device merge for collections (used by db.js importLearningBackup / Gist Sync / Mirror / ZIP).
 */
export function mergeCollectionsStates(localRaw, remoteRaw) {
  const local = localRaw && typeof localRaw === 'object' ? localRaw : emptyState();
  const remote = remoteRaw && typeof remoteRaw === 'object' ? remoteRaw : emptyState();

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

  // Prune any locally-present collection deleted more recently on another device
  for (const [id, c] of [...byId.entries()]) {
    const delTs = mergedDeleted[id] || 0;
    if (delTs > (c.updatedAt || c.createdAt || 0)) {
      byId.delete(id);
    }
  }

  const items = [...byId.values()].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  return { items, deleted: mergedDeleted };
}

// ---------- Reusable Modals ----------

/**
 * Open modal to create or edit a folder/series collection and multi-select books belonging to it.
 */
export function openCollectionEditorModal({ collection = null, books = [], onSaved = () => {} }) {
  const isEdit = !!collection;
  let pickedColor = collection?.color || COLLECTION_COLORS[0];
  const selectedIds = new Set(collection?.bookIds || []);

  const bookRowsHtml = books.length
    ? books
        .map(
          (b) => `
            <label class="col-book-pick">
              <input type="checkbox" value="${escapeHtml(b.id)}" ${selectedIds.has(b.id) ? 'checked' : ''} />
              <span class="col-book-pick-title">${b.isGhost ? '☁️ ' : ''}${escapeHtml(b.title)}</span>
              <span class="col-book-pick-sub">${b.isGhost ? '云端待载入' : escapeHtml(b.author || '')}</span>
            </label>
          `,
        )
        .join('')
    : `<div style="font-size:12.5px;color:var(--text-muted);padding:10px 0;">书架中暂无可选书籍，创建文件夹后随时可将书移入。</div>`;

  const html = `
    <div style="display:flex;flex-direction:column;gap:14px;">
      <div>
        <label style="display:block;font-size:12.5px;color:var(--text-muted);margin-bottom:6px;">文件夹 / 系列名称</label>
        <input type="text" class="input" id="col-name-inp" value="${escapeHtml(collection?.name || '')}" placeholder="例如：英文合集" maxlength="40" />
      </div>

      <div>
        <label style="display:block;font-size:12.5px;color:var(--text-muted);margin-bottom:6px;">标签色标</label>
        <div class="col-color-row" id="col-colors">
          ${COLLECTION_COLORS.map(
            (c) => `<button type="button" class="col-swatch ${c === pickedColor ? 'active' : ''}" data-color="${c}" style="background:${c};" aria-label="${c}"></button>`,
          ).join('')}
        </div>
      </div>

      <div>
        <label style="display:block;font-size:12.5px;color:var(--text-muted);margin-bottom:6px;">选择归入此合集的书籍（可多选，支持后续随时调整）</label>
        <div class="col-book-list" id="col-book-list">${bookRowsHtml}</div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding-top:6px;">
        <div>
          ${isEdit ? `<button type="button" class="btn btn-sm btn-danger" id="col-btn-delete">删除文件夹</button>` : ''}
        </div>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn" id="col-btn-cancel">取消</button>
          <button type="button" class="btn btn-primary" id="col-btn-save">${isEdit ? '保存修改' : '创建文件夹'}</button>
        </div>
      </div>
    </div>
  `;

  openModal(isEdit ? `管理合集 · ${collection.name}` : '新建文件夹 / 系列合集', html, (modalEl, close) => {
    const nameInp = modalEl.querySelector('#col-name-inp');
    setTimeout(() => nameInp?.focus(), 30);

    modalEl.querySelectorAll('.col-swatch').forEach((btn) => {
      btn.addEventListener('click', () => {
        pickedColor = btn.dataset.color;
        modalEl.querySelectorAll('.col-swatch').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    modalEl.querySelector('#col-btn-cancel')?.addEventListener('click', close);

    modalEl.querySelector('#col-btn-delete')?.addEventListener('click', async () => {
      if (!confirm(`确定删除文件夹「${collection.name}」吗？（里面的书籍与进度不会被删除，仅回到未分类）`)) return;
      await deleteCollection(collection.id);
      showToast(`已删除文件夹「${collection.name}」`, 'info');
      close();
      onSaved(null);
    });

    modalEl.querySelector('#col-btn-save')?.addEventListener('click', async () => {
      const name = (nameInp?.value || '').trim();
      const checkedIds = [...modalEl.querySelectorAll('#col-book-list input[type="checkbox"]:checked')].map((i) => i.value);
      try {
        let saved = null;
        if (isEdit) {
          saved = await updateCollection(collection.id, { name, color: pickedColor, bookIds: checkedIds });
          showToast(`已更新合集「${saved.name}」`, 'success');
        } else {
          saved = await createCollection({ name, color: pickedColor, bookIds: checkedIds });
          showToast(`已创建合集「${saved.name}」`, 'success');
        }
        close();
        onSaved(saved);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}

/**
 * Open quick modal to move a single book into an existing folder, out to uncategorized, or create a new folder on the spot.
 */
export async function openMoveBookModal(book, { onMoved = () => {} } = {}) {
  const cols = await getCollections();
  const curCol = cols.find((c) => (c.bookIds || []).includes(book.id)) || null;

  const html = `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <div style="font-size:13px;color:var(--text-muted);">
        为《<strong style="color:var(--text-strong);">${escapeHtml(book.title)}</strong>》选择所属文件夹：
      </div>

      <div class="col-move-list">
        <button type="button" class="col-move-item ${!curCol ? 'active' : ''}" data-target="">
          <span>📚 未分类（书架根目录）</span>
          ${!curCol ? '<span class="badge badge-accent">当前</span>' : ''}
        </button>
        ${cols
          .map(
            (c) => `
              <button type="button" class="col-move-item ${curCol?.id === c.id ? 'active' : ''}" data-target="${escapeHtml(c.id)}">
                <span style="display:flex;align-items:center;gap:8px;">
                  <span class="col-dot" style="background:${escapeHtml(c.color || '#2dd4bf')};"></span>
                  <span>${escapeHtml(c.name)}</span>
                  <span style="font-size:11.5px;color:var(--text-muted);">(${(c.bookIds || []).length} 本)</span>
                </span>
                ${curCol?.id === c.id ? '<span class="badge badge-accent">当前</span>' : ''}
              </button>
            `,
          )
          .join('')}
      </div>

      <div style="border-top:1px solid var(--border);padding-top:12px;display:flex;gap:8px;">
        <input type="text" class="input" id="col-quick-new" placeholder="或直接输入新文件夹名并创建…" maxlength="40" />
        <button type="button" class="btn btn-primary btn-sm" id="col-quick-create">新建并移入</button>
      </div>
    </div>
  `;

  openModal('归类到文件夹 / 合集', html, (modalEl, close) => {
    modalEl.querySelectorAll('.col-move-item').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetId = btn.dataset.target || '';
        await assignBooksToCollection(book.id, targetId);
        const targetCol = cols.find((c) => c.id === targetId);
        showToast(targetCol ? `已移入「${targetCol.name}」` : '已移回未分类', 'success', 1800);
        close();
        onMoved();
      });
    });

    modalEl.querySelector('#col-quick-create')?.addEventListener('click', async () => {
      const name = (modalEl.querySelector('#col-quick-new')?.value || '').trim();
      if (!name) {
        showToast('请输入新文件夹名称', 'error');
        return;
      }
      try {
        const created = await createCollection({ name, bookIds: [book.id] });
        showToast(`已创建「${created.name}」并移入本书`, 'success');
        close();
        onMoved();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });
}
