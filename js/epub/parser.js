/**
 * Full EPUB & Text Parser for BilingualType.
 * - Reads EPUB2 / EPUB3 container, metadata, cover, TOC (Nav + NCX)
 * - Groups illustration-split spine files into logical chapters (matching bilingual-epub-studio)
 * - Extracts bilingual source/translation pairs via bilingual.js
 * - Extracts cover & chapter illustrations into Blob assets
 */

import { readZip } from './zip.js';
import { parseXhtml, parseXml } from './xmlfix.js';
import { detectLanguage, extractDocumentBlocks } from './bilingual.js';
import { computeBookFingerprint } from '../sync/fingerprint.js';
import { countWords, paginateParagraphs } from '../utils.js';

const SKIP_FILE_RE = /(^|\/)(toc|nav|copyright|colophon|cover|titlepage|title_page|newsletter|caution|bookwalker|advertisement)([^a-z/][^/]*)?\.(x?html?|xml)$/i;

function stripHtmlToPlainText(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (!/[<>]|&[a-z#0-9]+;/i.test(s)) return s;
  try {
    const withBreaks = s
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\/\s*(p|div|li|h[1-6])\s*>/gi, '\n');
    const doc = new DOMParser().parseFromString(withBreaks, 'text/html');
    const text = (doc.body?.textContent || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
    return text || s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  } catch {
    return s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
}

function posixDirname(p) {
  const idx = p.lastIndexOf('/');
  return idx < 0 ? '' : p.slice(0, idx);
}

function posixNorm(p) {
  const parts = p.split('/');
  const out = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

function posixJoin(a, b) {
  if (!a) return posixNorm(b);
  return posixNorm(`${a}/${b}`);
}

function guessMime(path) {
  const ext = (path.split('.').pop() || '').toLowerCase();
  const map = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    svg: 'image/svg+xml',
  };
  return map[ext] || 'application/octet-stream';
}

function getOpfPath(files) {
  const containerBytes = files.get('META-INF/container.xml');
  if (!containerBytes) throw new Error('EPUB 缺少 META-INF/container.xml');
  const doc = parseXml(containerBytes);
  const rf = doc.getElementsByTagNameNS('*', 'rootfile')[0] || doc.getElementsByTagName('rootfile')[0];
  if (!rf) throw new Error('container.xml 缺少 <rootfile>');
  return rf.getAttribute('full-path');
}

function readMetadata(opfDoc, opfDir, files, manifestById) {
  const getDC = (local) => {
    const els = [...opfDoc.getElementsByTagNameNS('*', local)];
    return els.map((e) => (e.textContent || '').trim()).filter(Boolean);
  };
  const title = stripHtmlToPlainText(getDC('title')[0] || 'Untitled Book');
  const author = stripHtmlToPlainText(getDC('creator').join(' & ') || 'Unknown Author');
  const language = getDC('language')[0] || '';
  const description = stripHtmlToPlainText(getDC('description')[0] || '');
  const dateRaw = getDC('date')[0] || '';
  const yearMatch = dateRaw.match(/\b(19|20)\d{2}\b/);
  const year = yearMatch ? yearMatch[0] : '';

  // Find cover image path
  let coverPath = '';
  const items = [...opfDoc.getElementsByTagNameNS('*', 'item')];
  for (const it of items) {
    const props = (it.getAttribute('properties') || '').split(/\s+/);
    if (props.includes('cover-image') && it.getAttribute('href')) {
      coverPath = posixJoin(opfDir, decodeURIComponent(it.getAttribute('href')));
      break;
    }
  }
  if (!coverPath) {
    const metas = [...opfDoc.getElementsByTagNameNS('*', 'meta')];
    for (const m of metas) {
      if ((m.getAttribute('name') || '').toLowerCase() === 'cover') {
        const cid = m.getAttribute('content');
        const entry = manifestById.get(cid);
        if (entry && entry.href) {
          coverPath = posixJoin(opfDir, decodeURIComponent(entry.href));
          break;
        }
      }
    }
  }
  if (!coverPath) {
    for (const [name] of files.entries()) {
      if (/cover.*\.(jpg|jpeg|png|webp)$/i.test(name)) {
        coverPath = name;
        break;
      }
    }
  }
  // Fallback: inspect cover.xhtml / titlepage.xhtml or first spine XHTML for embedded <img> / SVG <image>
  if (!coverPath) {
    const candidateXhtmls = [];
    for (const it of items) {
      const href = it.getAttribute('href') || '';
      const id = (it.getAttribute('id') || '').toLowerCase();
      if (/\.(xhtml|html|htm)$/i.test(href) && (/cover|titlepage/i.test(href) || /cover/.test(id))) {
        candidateXhtmls.push(posixJoin(opfDir, decodeURIComponent(href)));
      }
    }
    const firstRef = opfDoc.getElementsByTagNameNS('*', 'itemref')[0];
    if (firstRef) {
      const firstEntry = manifestById.get(firstRef.getAttribute('idref'));
      if (firstEntry?.href) {
        const fp = posixJoin(opfDir, decodeURIComponent(firstEntry.href));
        if (!candidateXhtmls.includes(fp)) candidateXhtmls.push(fp);
      }
    }
    for (const xh of candidateXhtmls) {
      if (!files.has(xh)) continue;
      try {
        const xdoc = parseXhtml(files.get(xh));
        const xdir = posixDirname(xh);
        const allNodes = xdoc.getElementsByTagName('*');
        for (let i = 0; i < allNodes.length; i++) {
          const t = (allNodes[i].localName || allNodes[i].tagName || '').toLowerCase();
          let rawSrc = '';
          if (t === 'img') rawSrc = allNodes[i].getAttribute('src') || '';
          else if (t === 'image') {
            rawSrc =
              allNodes[i].getAttribute('href') ||
              allNodes[i].getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
              allNodes[i].getAttribute('xlink:href') ||
              '';
          }
          if (rawSrc) {
            const resolved = posixJoin(xdir, decodeURIComponent(rawSrc));
            if (files.has(resolved)) {
              coverPath = resolved;
              break;
            }
          }
        }
        if (coverPath) break;
      } catch {}
    }
  }
  if (coverPath && !files.has(coverPath)) coverPath = '';

  return { title, author, language, description, year, coverPath };
}

function readToc(opfDoc, opfDir, files) {
  const tocMap = new Map(); // normalized xhtml path -> chapter label
  const items = [...opfDoc.getElementsByTagNameNS('*', 'item')];

  // Try EPUB3 nav first
  for (const item of items) {
    const props = (item.getAttribute('properties') || '').split(/\s+/);
    const href = item.getAttribute('href');
    if (props.includes('nav') && href) {
      const npath = posixJoin(opfDir, decodeURIComponent(href));
      if (files.has(npath)) {
        try {
          const doc = parseXhtml(files.get(npath));
          const ndir = posixDirname(npath);
          const navs = [...doc.getElementsByTagName('nav')];
          const tocNav =
            navs.find((n) =>
              ((n.getAttributeNS?.('http://www.idpf.org/2007/ops', 'type') || n.getAttribute('epub:type') || '').toLowerCase().split(/\s+/).includes('toc'))
            ) || navs[0] || doc;
          const links = [...tocNav.getElementsByTagName('a')];
          for (const a of links) {
            const rawHref = (a.getAttribute('href') || '').split('#')[0];
            const label = (a.textContent || '').replace(/\s+/g, ' ').trim();
            if (rawHref && !/^(https?:|mailto:)/i.test(rawHref)) {
              const full = posixJoin(ndir, decodeURIComponent(rawHref));
              if (!tocMap.has(full) && label) tocMap.set(full, label);
            }
          }
        } catch {}
      }
    }
  }

  // Fallback to EPUB2 NCX
  if (tocMap.size === 0) {
    for (const item of items) {
      const href = item.getAttribute('href');
      if (item.getAttribute('media-type') === 'application/x-dtbncx+xml' && href) {
        const cpath = posixJoin(opfDir, decodeURIComponent(href));
        if (files.has(cpath)) {
          try {
            const ncx = parseXml(files.get(cpath));
            const cdir = posixDirname(cpath);
            const navPoints = [...ncx.getElementsByTagNameNS('*', 'navPoint')];
            for (const np of navPoints) {
              const labelEl = np.getElementsByTagNameNS('*', 'text')[0];
              const contentEl = np.getElementsByTagNameNS('*', 'content')[0];
              const src = (contentEl?.getAttribute('src') || '').split('#')[0];
              const label = (labelEl?.textContent || '').replace(/\s+/g, ' ').trim();
              if (src) {
                const full = posixJoin(cdir, decodeURIComponent(src));
                if (!tocMap.has(full) && label) tocMap.set(full, label);
              }
            }
          } catch {}
        }
      }
    }
  }

  return tocMap;
}

function isTocDoc(doc) {
  const b = doc.getElementsByTagName('body')[0];
  return !!(b && (b.getAttribute('class') || '').toLowerCase().includes('toc'));
}

/**
 * Parse an EPUB ArrayBuffer into { book, chapters, assets, diagnostics }.
 */
export async function parseEpubFile(arrayBuffer, { fileName = 'book.epub', wordsPerPage = 280, onProgress = () => {} } = {}) {
  onProgress(10, '正在解压 EPUB 容器…');
  const files = await readZip(arrayBuffer);
  const opfPath = getOpfPath(files);
  const opfDir = posixDirname(opfPath);
  const opfDoc = parseXml(files.get(opfPath));

  const manifestById = new Map();
  let hasStudioCss = false;
  for (const item of opfDoc.getElementsByTagNameNS('*', 'item')) {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    const mediaType = item.getAttribute('media-type') || '';
    if (id && href) manifestById.set(id, { href, mediaType });
    if (id === 'bilingual-studio-css' || (href || '').includes('bilingual-studio.css')) {
      hasStudioCss = true;
    }
  }

  const spinePaths = [];
  for (const ref of opfDoc.getElementsByTagNameNS('*', 'itemref')) {
    const entry = manifestById.get(ref.getAttribute('idref'));
    if (entry && entry.href) {
      const full = posixJoin(opfDir, decodeURIComponent(entry.href));
      const mt = (entry.mediaType || '').toLowerCase();
      const isHtmlDoc =
        mt.includes('xhtml') ||
        mt.includes('html') ||
        /\.(xhtml|html|htm|xml)$/i.test(full);
      if (files.has(full) && isHtmlDoc) {
        spinePaths.push(full);
      }
    }
  }

  const meta = readMetadata(opfDoc, opfDir, files, manifestById);
  const tocMap = readToc(opfDoc, opfDir, files);
  const useTocGrouping = tocMap.size >= 3;

  const tempAssets = [];
  const assetPathToTempIdx = new Map();

  const registerImageAsset = (zipPath) => {
    if (!zipPath || !files.has(zipPath)) return null;
    if (assetPathToTempIdx.has(zipPath)) return assetPathToTempIdx.get(zipPath);
    const bytes = files.get(zipPath);
    if (!bytes || bytes.length === 0) return null;
    const idx = tempAssets.length;
    const mime = guessMime(zipPath);
    tempAssets.push({ idx, mime, blob: new Blob([bytes], { type: mime }) });
    assetPathToTempIdx.set(zipPath, idx);
    return idx;
  };

  let coverTempIdx = null;
  if (meta.coverPath) {
    coverTempIdx = registerImageAsset(meta.coverPath);
  }

  onProgress(30, `正在解析 ${spinePaths.length} 个页面并识别双语结构…`);

  // Group illustration-split spine files into logical chapters via TOC
  const rawGroups = [];
  let curGroup = null;
  const formatVotes = new Map();

  const flushGroup = () => {
    if (curGroup && curGroup.paragraphs.length > 0) {
      rawGroups.push(curGroup);
    }
    curGroup = null;
  };

  for (let i = 0; i < spinePaths.length; i++) {
    const sp = spinePaths[i];
    if (i % 6 === 0) {
      onProgress(30 + Math.round((i / Math.max(1, spinePaths.length)) * 55), `解析章节文件 ${i + 1}/${spinePaths.length}…`);
    }
    if (SKIP_FILE_RE.test(sp)) {
      flushGroup();
      continue;
    }

    const doc = parseXhtml(files.get(sp));
    if (isTocDoc(doc)) {
      flushGroup();
      continue;
    }

    const extracted = extractDocumentBlocks(doc, { hasStudioCss });
    const spDir = posixDirname(sp);

    // Pure illustration page between text files of same logical chapter
    if (extracted.blocks.length === 0) {
      if (curGroup && extracted.standaloneImages.length) {
        const resolvedIds = extracted.standaloneImages
          .map((src) => registerImageAsset(posixJoin(spDir, decodeURIComponent(src))))
          .filter(Boolean);
        if (resolvedIds.length && curGroup.paragraphs.length) {
          const lastP = curGroup.paragraphs[curGroup.paragraphs.length - 1];
          lastP.trailingImages = [...(lastP.trailingImages || []), ...resolvedIds];
        }
      }
      continue;
    }

    // Start new logical chapter at TOC boundary (or per file if no TOC)
    if ((!useTocGrouping || tocMap.has(sp)) && curGroup && curGroup.paragraphs.length > 0) {
      flushGroup();
    }

    if (!curGroup) {
      curGroup = {
        files: [],
        tocTitle: tocMap.get(sp) || '',
        paragraphs: [],
      };
    } else if (!curGroup.tocTitle && tocMap.has(sp)) {
      curGroup.tocTitle = tocMap.get(sp);
    }

    curGroup.files.push(sp);
    if (extracted.format !== 'monolingual') {
      formatVotes.set(extracted.format, (formatVotes.get(extracted.format) || 0) + extracted.blocks.length);
    }

    for (const blk of extracted.blocks) {
      const imgs = (blk.rawImages || [])
        .map((src) => registerImageAsset(posixJoin(spDir, decodeURIComponent(src))))
        .filter(Boolean);
      const trailing = (blk.trailingImages || [])
        .map((src) => registerImageAsset(posixJoin(spDir, decodeURIComponent(src))))
        .filter(Boolean);

      curGroup.paragraphs.push({
        text: blk.text,
        rubyHtml: blk.rubyHtml || '',
        translation: blk.translation || '',
        isHeading: !!blk.isHeading,
        images: imgs,
        trailingImages: trailing,
      });
    }
  }
  flushGroup();

  // Filter out tiny non-story frontmatter fragments (keep if the whole book is very short)
  let filteredGroups = rawGroups.filter((g) => g.paragraphs.length >= 2 || rawGroups.length <= 2);
  if (!filteredGroups.length) filteredGroups = rawGroups;
  if (!filteredGroups.length) {
    throw new Error('未能从该 EPUB 中提取到有效正文段落');
  }

  // Pick dominant bilingual format
  let bilingualFormat = 'monolingual';
  let bestVote = 0;
  for (const [fmt, cnt] of formatVotes.entries()) {
    if (cnt > bestVote) {
      bestVote = cnt;
      bilingualFormat = fmt;
    }
  }

  // Detect real source & translation languages from extracted text (NOT trusting base dc:language blindly!)
  const sampleSrc = [];
  const sampleTrans = [];
  let translatedParaCount = 0;
  let totalParaCount = 0;

  for (const g of filteredGroups) {
    for (const p of g.paragraphs) {
      totalParaCount++;
      if (sampleSrc.length < 80) sampleSrc.push(p.text);
      if (p.translation) {
        translatedParaCount++;
        if (sampleTrans.length < 80) sampleTrans.push(p.translation);
      }
    }
  }

  const language = detectLanguage(sampleSrc, meta.language);
  const isBilingual = translatedParaCount >= Math.max(2, totalParaCount * 0.05);
  const transLanguage = isBilingual ? detectLanguage(sampleTrans, '') : '';

  // Deterministic content fingerprint ID so re-importing the same EPUB on any device re-links progress!
  const finalTitle = meta.title || fileName.replace(/\.epub$/i, '');
  const bookId = await computeBookFingerprint({
    title: finalTitle,
    author: meta.author,
    chapters: filteredGroups,
  });

  const makeAssetId = (idx) => (idx == null ? null : `${bookId}::img_${idx}`);
  const assets = tempAssets.map((a) => ({
    id: makeAssetId(a.idx),
    bookId,
    mime: a.mime,
    blob: a.blob,
  }));
  const coverAssetId = makeAssetId(coverTempIdx);

  // Remap temporary numeric image indices inside paragraphs to final deterministic asset IDs
  for (const g of filteredGroups) {
    for (const p of g.paragraphs) {
      if (p.images?.length) p.images = p.images.map(makeAssetId).filter(Boolean);
      if (p.trailingImages?.length) p.trailingImages = p.trailingImages.map(makeAssetId).filter(Boolean);
    }
  }

  // Build final chapters & metadata
  const chapters = [];
  const chaptersMeta = [];
  let totalWords = 0;
  let totalChars = 0;
  let totalPages = 0;

  filteredGroups.forEach((g, idx) => {
    const firstHeading = g.paragraphs.find((p) => p.isHeading)?.text;
    const title = g.tocTitle || firstHeading || `Chapter ${idx + 1}`;
    const wordCount = g.paragraphs.reduce((acc, p) => acc + countWords(p.text), 0);
    const charCount = g.paragraphs.reduce((acc, p) => acc + p.text.length, 0);
    const pages = paginateParagraphs(g.paragraphs, wordsPerPage);
    const pageCount = Math.max(1, pages.length);

    totalWords += wordCount;
    totalChars += charCount;
    totalPages += pageCount;

    chapters.push({
      id: `${bookId}::${idx}`,
      bookId,
      index: idx,
      title,
      paragraphs: g.paragraphs,
      wordCount,
      charCount,
    });

    chaptersMeta.push({
      index: idx,
      title,
      wordCount,
      charCount,
      paraCount: g.paragraphs.length,
      pageCount,
    });
  });

  const book = {
    id: bookId,
    fingerprint: bookId,
    sourceFileName: fileName,
    title: finalTitle,
    author: meta.author,
    description: meta.description,
    year: meta.year,
    language,
    transLanguage,
    isBilingual,
    bilingualFormat: isBilingual ? bilingualFormat : 'monolingual',
    translatedRatio: totalParaCount ? Math.round((translatedParaCount / totalParaCount) * 100) : 0,
    totalWords,
    totalChars,
    totalPages,
    chapterCount: chapters.length,
    chaptersMeta,
    coverAssetId,
    isDemo: false,
    isInlineSyncable: false,
    createdAt: Date.now(),
    lastOpenedAt: Date.now(),
  };

  // Sample bilingual pairs for import preview
  const samplePairs = [];
  for (const ch of chapters) {
    for (const p of ch.paragraphs) {
      if (!p.isHeading && p.text.length > 8) {
        samplePairs.push({ text: p.text, translation: p.translation, rubyHtml: p.rubyHtml });
        if (samplePairs.length >= 3) break;
      }
    }
    if (samplePairs.length >= 3) break;
  }

  onProgress(100, '解析完成！');

  return {
    book,
    chapters,
    assets,
    diagnostics: {
      hasStudioCss,
      bilingualFormat: book.bilingualFormat,
      totalParaCount,
      translatedParaCount,
      imageAssetsCount: assets.length,
      samplePairs,
    },
  };
}

/**
 * Create a book from plain text or pasted bilingual text (optional alternating lines).
 */
export async function parsePlainTextBook({
  title = 'Quick Practice',
  author = 'Custom Text',
  rawText = '',
  bilingualAlternating = false,
  wordsPerPage = 280,
}) {
  const lines = rawText
    .replace(/\r\n?/g, '\n')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (!lines.length) throw new Error('请输入至少一段练习文本');

  const paragraphs = [];
  if (bilingualAlternating && lines.length >= 2) {
    for (let i = 0; i < lines.length; i += 2) {
      paragraphs.push({
        text: lines[i],
        rubyHtml: '',
        translation: lines[i + 1] || '',
        isHeading: false,
        images: [],
        trailingImages: [],
      });
    }
  } else {
    for (const line of lines) {
      paragraphs.push({
        text: line,
        rubyHtml: '',
        translation: '',
        isHeading: false,
        images: [],
        trailingImages: [],
      });
    }
  }

  const finalTitle = title.trim() || '自定义文本练习';
  const finalAuthor = author.trim() || '自定义导入';
  const bookId = await computeBookFingerprint({
    title: finalTitle,
    author: finalAuthor,
    chapters: [{ paragraphs }],
  });
  const language = detectLanguage(paragraphs.map((p) => p.text), 'en');
  const isBilingual = paragraphs.some((p) => !!p.translation);
  const transLanguage = isBilingual ? detectLanguage(paragraphs.map((p) => p.translation).filter(Boolean), 'zh') : '';
  const wordCount = paragraphs.reduce((acc, p) => acc + countWords(p.text), 0);
  const charCount = paragraphs.reduce((acc, p) => acc + p.text.length, 0);
  const pageCount = Math.max(1, paginateParagraphs(paragraphs, wordsPerPage).length);

  const chapter = {
    id: `${bookId}::0`,
    bookId,
    index: 0,
    title: title || 'Chapter 1',
    paragraphs,
    wordCount,
    charCount,
  };

  const book = {
    id: bookId,
    fingerprint: bookId,
    sourceFileName: `${finalTitle}.txt`,
    title: finalTitle,
    author: finalAuthor,
    description: '由文本文件或剪贴板直接创建的练习本。',
    year: String(new Date().getFullYear()),
    language,
    transLanguage,
    isBilingual,
    bilingualFormat: isBilingual ? 'pasted' : 'monolingual',
    translatedRatio: isBilingual ? 100 : 0,
    totalWords: wordCount,
    totalChars: charCount,
    totalPages: pageCount,
    chapterCount: 1,
    chaptersMeta: [{ index: 0, title: chapter.title, wordCount, charCount, paraCount: paragraphs.length, pageCount }],
    coverAssetId: null,
    isDemo: false,
    isInlineSyncable: charCount <= 60000,
    createdAt: Date.now(),
    lastOpenedAt: Date.now(),
  };

  return { book, chapters: [chapter], assets: [] };
}
