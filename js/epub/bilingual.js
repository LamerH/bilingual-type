/**
 * Native Bilingual EPUB Extractor.
 *
 * Seamlessly supports all 4 formats produced by `bilingual-epub-studio`
 * plus wild bilingual EPUBs (koboSpan / opacity:0.4) and plain monolingual EPUBs:
 *   1. `studio-popup`   : .bt-src with <a class="bt-note-ref" href="#bt-fn-N"> + <section class="bt-footnotes"><aside id="bt-fn-N">
 *   2. `studio-details` : .bt-src paired with <details class="bt-fold"><summary>...</summary><p class="bt-trans">...</p></details>
 *   3. `studio-parallel`: .bt-src paired with .bt-trans (handles both source-first & base-first and 1:N / N:1 merges)
 *   4. `swap-parallel`  : style="opacity:0.4" and/or .koboSpan source <p> paired with unmarked sibling <p>
 *   5. `monolingual`    : standard single-language EPUB paragraphs & headings
 *
 * Preserves Japanese <ruby>/<rt> as sanitized `rubyHtml` while strictly stripping <rt>/<rp>
 * and noteref markers (`译`) from typing target `text`.
 */

const EPUB_NS = 'http://www.idpf.org/2007/ops';
const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'rt', 'rp', 'summary']);
const NOISE_CREDIT_RE = /^(台版|轻之国度|录入|图源|转自|百合会|扫图|仅供个人学习|禁作商业|更多小说与漫画|轻小说文库|wenku8|LKID|校对[:：]|翻译[:：]|制作[:：])/i;

function getClasses(el) {
  if (!el || !el.getAttribute) return [];
  return (el.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean);
}

function hasClass(el, cls) {
  return getClasses(el).includes(cls);
}

function getEpubType(el) {
  if (!el || !el.getAttribute) return '';
  return (
    (el.getAttributeNS ? el.getAttributeNS(EPUB_NS, 'type') : '') ||
    el.getAttribute('epub:type') ||
    ''
  ).toLowerCase();
}

function isNoteRef(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = (el.localName || el.tagName || '').toLowerCase();
  if (tag !== 'a') return false;
  if (hasClass(el, 'bt-note-ref')) return true;
  if ((el.getAttribute('role') || '').toLowerCase() === 'doc-noteref') return true;
  if (getEpubType(el).split(/\s+/).includes('noteref')) return true;
  return false;
}

function isFootnotesContainer(el) {
  if (!el || el.nodeType !== 1) return false;
  if (hasClass(el, 'bt-footnotes')) return true;
  const et = getEpubType(el).split(/\s+/);
  if (et.includes('footnotes')) return true;
  return false;
}

function isKoboJapaneseP(el) {
  if (!el || !el.getElementsByTagName) return false;
  const all = el.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    if (hasClass(all[i], 'koboSpan')) return true;
  }
  return false;
}

function hasOpacityMarker(el) {
  const st = (el.getAttribute('style') || '').replace(/\s+/g, '').toLowerCase();
  return st.includes('opacity:0.');
}

function isMarkedLegacySource(el) {
  return isKoboJapaneseP(el) || hasOpacityMarker(el);
}

export function cleanInlineWhitespace(s) {
  return (s || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\u3000+/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]*\n[ \t]*/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function escapeHtmlMini(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Extract clean typing text (stripping <rt>/<rp> and noteref badges like `译`)
 * plus optional sanitized `rubyHtml` if the element contains <ruby>.
 */
export function extractSourceContent(el) {
  let plain = '';
  let hasRuby = false;

  function walkPlain(node) {
    for (const ch of node.childNodes) {
      if (ch.nodeType === 3) {
        plain += ch.nodeValue || '';
      } else if (ch.nodeType === 1) {
        const tag = (ch.localName || ch.tagName || '').toLowerCase();
        if (SKIP_TAGS.has(tag) || isNoteRef(ch)) continue;
        if (tag === 'br') {
          plain += ' ';
          continue;
        }
        if (tag === 'ruby') hasRuby = true;
        walkPlain(ch);
      }
    }
  }
  walkPlain(el);

  let rubyHtml = '';
  if (hasRuby) {
    function walkRuby(node) {
      let out = '';
      for (const ch of node.childNodes) {
        if (ch.nodeType === 3) {
          out += escapeHtmlMini(ch.nodeValue || '');
        } else if (ch.nodeType === 1) {
          const tag = (ch.localName || ch.tagName || '').toLowerCase();
          if (tag === 'script' || tag === 'style' || tag === 'rp' || isNoteRef(ch)) continue;
          if (tag === 'ruby') {
            out += `<ruby>${walkRuby(ch)}</ruby>`;
          } else if (tag === 'rt') {
            out += `<rt>${escapeHtmlMini(cleanInlineWhitespace(ch.textContent || ''))}</rt>`;
          } else if (tag === 'br') {
            out += ' ';
          } else {
            out += walkRuby(ch);
          }
        }
      }
      return out;
    }
    rubyHtml = cleanInlineWhitespace(walkRuby(el));
  }

  return {
    text: cleanInlineWhitespace(plain),
    rubyHtml,
  };
}

function extractTranslationText(el) {
  let plain = '';
  function walk(node) {
    for (const ch of node.childNodes) {
      if (ch.nodeType === 3) {
        plain += ch.nodeValue || '';
      } else if (ch.nodeType === 1) {
        const tag = (ch.localName || ch.tagName || '').toLowerCase();
        if (SKIP_TAGS.has(tag)) continue;
        if (tag === 'br') {
          plain += ' ';
          continue;
        }
        walk(ch);
      }
    }
  }
  walk(el);
  return cleanInlineWhitespace(plain);
}

/**
 * Collect image src/href references inside a node (resolving relative to file path).
 */
function findImageSrcs(el) {
  const srcs = [];
  if (!el || el.nodeType !== 1) return srcs;
  const tag = (el.localName || el.tagName || '').toLowerCase();
  if (tag === 'img') {
    const s = el.getAttribute('src');
    if (s) srcs.push(s);
    return srcs;
  }
  if (tag === 'image') {
    const s = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || el.getAttribute('xlink:href');
    if (s) srcs.push(s);
    return srcs;
  }
  const imgs = el.getElementsByTagName ? el.getElementsByTagName('*') : [];
  for (let i = 0; i < imgs.length; i++) {
    const t = (imgs[i].localName || imgs[i].tagName || '').toLowerCase();
    if (t === 'img') {
      const s = imgs[i].getAttribute('src');
      if (s) srcs.push(s);
    } else if (t === 'image') {
      const s = imgs[i].getAttribute('href') || imgs[i].getAttributeNS('http://www.w3.org/1999/xlink', 'href') || imgs[i].getAttribute('xlink:href');
      if (s) srcs.push(s);
    }
  }
  return srcs;
}

/**
 * Detect script/language from extracted text samples.
 */
export function detectLanguage(texts, opfLang = '') {
  const sample = texts.slice(0, 60).join(' ');
  if (!sample.trim()) return (opfLang || 'en').slice(0, 2).toLowerCase() || 'en';

  const kana = (sample.match(/[\u3040-\u309f\u30a0-\u30ff]/g) || []).length;
  const han = (sample.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
  const latin = (sample.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) || []).length;

  if (kana >= 8 && kana + han > latin * 0.4) return 'ja';
  if (han >= 12 && han > latin && kana < 6) return 'zh';
  if (latin >= 10) {
    // Distinguish French/German/Spanish/English roughly if OPF gives a Latin hint
    const hint = (opfLang || '').slice(0, 2).toLowerCase();
    if (['fr', 'de', 'es', 'it', 'pt'].includes(hint)) return hint;
    const frMarks = (sample.match(/[éèêëàâçùûôîœ«»]/gi) || []).length;
    if (frMarks >= 6 && frMarks / latin > 0.025) return 'fr';
    return 'en';
  }
  return (opfLang || 'en').slice(0, 2).toLowerCase() || 'en';
}

/**
 * Inspect a single XHTML document and extract structured bilingual/monolingual blocks.
 *
 * Returns:
 *   {
 *     format: 'studio-popup' | 'studio-details' | 'studio-parallel' | 'swap-parallel' | 'monolingual',
 *     blocks: [{ text, rubyHtml, translation, isHeading, rawImages }],
 *     standaloneImages: [rawSrc, ...]
 *   }
 */
export function extractDocumentBlocks(doc, { hasStudioCss = false } = {}) {
  const body = doc.getElementsByTagName('body')[0] || doc.documentElement;
  if (!body) return { format: 'monolingual', blocks: [], standaloneImages: [] };

  // 1. Collect EPUB3 popup footnotes (if any)
  const footnoteMap = new Map();
  const allEls = [...body.getElementsByTagName('*')];
  let hasBtSrc = false;
  let hasBtTrans = false;
  let hasBtFold = false;
  let hasNoteRefs = false;
  let legacyMarkedCount = 0;
  let legacyUnmarkedCount = 0;

  for (const el of allEls) {
    const tag = (el.localName || el.tagName || '').toLowerCase();
    if (hasClass(el, 'bt-src')) hasBtSrc = true;
    if (hasClass(el, 'bt-trans')) hasBtTrans = true;
    if (tag === 'details' && hasClass(el, 'bt-fold')) hasBtFold = true;
    if (isNoteRef(el)) hasNoteRefs = true;

    const isFnAside =
      hasClass(el, 'bt-footnote') ||
      (el.getAttribute('role') || '').toLowerCase() === 'doc-footnote' ||
      getEpubType(el).split(/\s+/).includes('footnote');
    if (isFnAside && el.getAttribute('id')) {
      const ps = [...el.getElementsByTagName('*')].filter((n) => (n.localName || n.tagName || '').toLowerCase() === 'p');
      const fnText = ps.length
        ? ps.map((p) => extractTranslationText(p)).filter(Boolean).join('\n')
        : extractTranslationText(el);
      if (fnText) footnoteMap.set(el.getAttribute('id'), fnText);
    }
  }

  // Determine document format
  let format = 'monolingual';
  if (hasNoteRefs && footnoteMap.size > 0) {
    format = 'studio-popup';
  } else if (hasBtFold) {
    format = 'studio-details';
  } else if (hasBtSrc && hasBtTrans) {
    format = 'studio-parallel';
  } else {
    // Check swap/wild bilingual pattern (koboSpan or opacity:0.4 alternating with unmarked <p>)
    for (const el of allEls) {
      const tag = (el.localName || el.tagName || '').toLowerCase();
      if (tag !== 'p') continue;
      if (el.closest && el.closest('section.bt-footnotes, details.bt-fold')) continue;
      const t = cleanInlineWhitespace(el.textContent || '');
      if (!t) continue;
      if (isMarkedLegacySource(el)) legacyMarkedCount++;
      else legacyUnmarkedCount++;
    }
    const legacyTotal = legacyMarkedCount + legacyUnmarkedCount;
    if (
      legacyMarkedCount >= 2 &&
      legacyUnmarkedCount >= 2 &&
      legacyMarkedCount / legacyTotal >= 0.2 &&
      legacyMarkedCount / legacyTotal <= 0.8
    ) {
      format = 'swap-parallel';
    } else if (hasBtSrc && hasStudioCss) {
      format = 'studio-parallel';
    }
  }

  // 2. Walk body in clean document order, skipping footnotes section and not recursing into details.bt-fold
  const tokens = []; // { kind: 'el'|'fold'|'image', el?, src? }
  const standaloneImages = [];

  function walkDom(node) {
    for (const ch of node.childNodes) {
      if (ch.nodeType !== 1) continue;
      const tag = (ch.localName || ch.tagName || '').toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'nav') continue;
      if (isFootnotesContainer(ch)) continue;

      if (tag === 'details' && hasClass(ch, 'bt-fold')) {
        tokens.push({ kind: 'fold', el: ch });
        continue;
      }

      if (tag === 'p' || HEADING_TAGS.has(tag)) {
        const imgs = findImageSrcs(ch);
        const textCheck = cleanInlineWhitespace(ch.textContent || '');
        if (!textCheck && imgs.length) {
          for (const s of imgs) {
            tokens.push({ kind: 'image', src: s });
            standaloneImages.push(s);
          }
        } else {
          tokens.push({ kind: 'el', el: ch, tag, imgs });
        }
        continue;
      }

      if (tag === 'img' || tag === 'image') {
        const srcs = findImageSrcs(ch);
        for (const s of srcs) {
          tokens.push({ kind: 'image', src: s });
          standaloneImages.push(s);
        }
        continue;
      }

      walkDom(ch);
    }
  }
  walkDom(body);

  // 3. Pair source & translation according to detected format
  const blocks = [];
  let pendingImages = [];

  const pushBlock = (block) => {
    if (!block.text) return;
    if (pendingImages.length) {
      block.rawImages = [...pendingImages, ...(block.rawImages || [])];
      pendingImages = [];
    }
    blocks.push(block);
  };

  if (format === 'studio-popup') {
    for (const tok of tokens) {
      if (tok.kind === 'image') {
        pendingImages.push(tok.src);
        continue;
      }
      if (tok.kind === 'fold') {
        const trans = extractFoldText(tok.el);
        if (trans && blocks.length && !blocks[blocks.length - 1].translation) {
          blocks[blocks.length - 1].translation = trans;
        }
        continue;
      }
      const { el, tag, imgs } = tok;
      const isHeading = HEADING_TAGS.has(tag);

      // In embed+popup, headings may still have class="bt-trans" immediately after a bt-src title paragraph
      if (hasClass(el, 'bt-trans')) {
        const t = extractTranslationText(el);
        if (t && blocks.length) {
          blocks[blocks.length - 1].translation = blocks[blocks.length - 1].translation
            ? `${blocks[blocks.length - 1].translation}\n${t}`
            : t;
        }
        continue;
      }

      const { text, rubyHtml } = extractSourceContent(el);
      if (!text) continue;
      if (!hasClass(el, 'bt-src') && !isMarkedLegacySource(el) && NOISE_CREDIT_RE.test(text)) continue;

      // Resolve any noteref link inside this element
      let translation = '';
      const anchors = [...el.getElementsByTagName('*')].filter(isNoteRef);
      if (anchors.length) {
        const parts = [];
        for (const a of anchors) {
          const href = (a.getAttribute('href') || '').trim();
          const id = href.startsWith('#') ? href.slice(1) : href.split('#')[1];
          if (id && footnoteMap.has(id)) parts.push(footnoteMap.get(id));
        }
        translation = parts.join('\n');
      }

      // Skip bare unclassed Chinese headings/lines if this doc already has .bt-src and this element has neither bt-src nor noteref
      if (hasBtSrc && !hasClass(el, 'bt-src') && !translation && !isHeading) {
        if (NOISE_CREDIT_RE.test(text)) continue;
      }

      pushBlock({ text, rubyHtml, translation, isHeading, rawImages: imgs || [] });
    }
  } else if (format === 'studio-details') {
    let pendingFoldTrans = '';
    for (const tok of tokens) {
      if (tok.kind === 'image') {
        pendingImages.push(tok.src);
        continue;
      }
      if (tok.kind === 'fold') {
        const trans = extractFoldText(tok.el);
        if (trans) {
          if (blocks.length && !blocks[blocks.length - 1].translation) {
            blocks[blocks.length - 1].translation = trans;
          } else {
            pendingFoldTrans = pendingFoldTrans ? `${pendingFoldTrans}\n${trans}` : trans;
          }
        }
        continue;
      }
      const { el, tag, imgs } = tok;
      const isHeading = HEADING_TAGS.has(tag);

      if (hasClass(el, 'bt-trans')) {
        const t = extractTranslationText(el);
        if (t && blocks.length) {
          blocks[blocks.length - 1].translation = blocks[blocks.length - 1].translation
            ? `${blocks[blocks.length - 1].translation}\n${t}`
            : t;
        }
        continue;
      }

      const { text, rubyHtml } = extractSourceContent(el);
      if (!text) continue;
      if (!hasClass(el, 'bt-src') && !isMarkedLegacySource(el) && NOISE_CREDIT_RE.test(text)) continue;

      pushBlock({
        text,
        rubyHtml,
        translation: pendingFoldTrans,
        isHeading,
        rawImages: imgs || [],
      });
      pendingFoldTrans = '';
    }
  } else if (format === 'studio-parallel') {
    // Detect whether bt-trans precedes bt-src (base-first) or follows bt-src (source-first)
    let firstSrcIdx = -1;
    let firstTransIdx = -1;
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.kind !== 'el') continue;
      if (firstSrcIdx < 0 && hasClass(tok.el, 'bt-src')) firstSrcIdx = i;
      if (firstTransIdx < 0 && hasClass(tok.el, 'bt-trans')) firstTransIdx = i;
      if (firstSrcIdx >= 0 && firstTransIdx >= 0) break;
    }
    const transBeforeSrc = firstTransIdx >= 0 && firstSrcIdx >= 0 && firstTransIdx < firstSrcIdx;

    let pendingTrans = '';
    for (const tok of tokens) {
      if (tok.kind === 'image') {
        pendingImages.push(tok.src);
        continue;
      }
      if (tok.kind === 'fold') {
        const trans = extractFoldText(tok.el);
        if (trans && blocks.length) {
          blocks[blocks.length - 1].translation = blocks[blocks.length - 1].translation
            ? `${blocks[blocks.length - 1].translation}\n${trans}`
            : trans;
        }
        continue;
      }
      const { el, tag, imgs } = tok;
      const isHeading = HEADING_TAGS.has(tag);

      if (hasClass(el, 'bt-trans')) {
        const t = extractTranslationText(el);
        if (!t) continue;
        if (transBeforeSrc) {
          pendingTrans = pendingTrans ? `${pendingTrans}\n${t}` : t;
        } else if (blocks.length) {
          blocks[blocks.length - 1].translation = blocks[blocks.length - 1].translation
            ? `${blocks[blocks.length - 1].translation}\n${t}`
            : t;
        }
        continue;
      }

      if (hasClass(el, 'bt-src')) {
        const { text, rubyHtml } = extractSourceContent(el);
        if (!text) continue;
        pushBlock({
          text,
          rubyHtml,
          translation: transBeforeSrc ? pendingTrans : '',
          isHeading,
          rawImages: imgs || [],
        });
        if (transBeforeSrc) pendingTrans = '';
        continue;
      }

      // Unmarked element in a studio-parallel file (e.g. chapter heading or unmatched paragraph)
      const { text, rubyHtml } = extractSourceContent(el);
      if (!text || NOISE_CREDIT_RE.test(text)) continue;
      // If it's a pure heading while we already have bt-src paragraphs, keep it only if it looks like source or heading
      if (isHeading) {
        pushBlock({ text, rubyHtml, translation: '', isHeading: true, rawImages: imgs || [] });
      }
    }
  } else if (format === 'swap-parallel') {
    for (const tok of tokens) {
      if (tok.kind === 'image') {
        pendingImages.push(tok.src);
        continue;
      }
      if (tok.kind !== 'el') continue;
      const { el, tag, imgs } = tok;
      const isHeading = HEADING_TAGS.has(tag);

      if (isMarkedLegacySource(el)) {
        const { text, rubyHtml } = extractSourceContent(el);
        if (!text) continue;
        pushBlock({ text, rubyHtml, translation: '', isHeading, rawImages: imgs || [] });
      } else {
        const t = extractTranslationText(el);
        if (!t || NOISE_CREDIT_RE.test(t)) continue;
        if (blocks.length) {
          blocks[blocks.length - 1].translation = blocks[blocks.length - 1].translation
            ? `${blocks[blocks.length - 1].translation}\n${t}`
            : t;
        } else if (isHeading) {
          pushBlock({ text: t, rubyHtml: '', translation: '', isHeading: true, rawImages: imgs || [] });
        }
      }
    }
  } else {
    // Plain monolingual EPUB
    for (const tok of tokens) {
      if (tok.kind === 'image') {
        pendingImages.push(tok.src);
        continue;
      }
      if (tok.kind !== 'el') continue;
      const { el, tag, imgs } = tok;
      const { text, rubyHtml } = extractSourceContent(el);
      if (!text) continue;
      pushBlock({
        text,
        rubyHtml,
        translation: '',
        isHeading: HEADING_TAGS.has(tag),
        rawImages: imgs || [],
      });
    }
  }

  // Trailing images attached to last block if present
  if (pendingImages.length && blocks.length) {
    blocks[blocks.length - 1].trailingImages = pendingImages;
  }

  return { format, blocks, standaloneImages };
}

function extractFoldText(detailsEl) {
  const ps = [...detailsEl.getElementsByTagName('*')].filter((n) => (n.localName || n.tagName || '').toLowerCase() === 'p');
  if (ps.length) {
    return ps.map((p) => extractTranslationText(p)).filter(Boolean).join('\n');
  }
  return extractTranslationText(detailsEl);
}
