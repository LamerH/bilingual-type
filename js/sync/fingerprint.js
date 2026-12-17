/**
 * Deterministic Content Fingerprinting for Books (v1.1).
 * Ensures re-importing the same EPUB or text on any device (or after clearing cache)
 * yields the exact same stable `fp_<16hex>` ID so progress & vocabulary re-link automatically.
 */

function fallbackHash64(str) {
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Compute deterministic `fp_<16hex>` ID from normalized book metadata + sampled chapter text.
 */
export async function computeBookFingerprint({ title = '', author = '', chapters = [] }) {
  const sampleParts = [
    normText(title).slice(0, 120),
    normText(author).slice(0, 80),
    String(chapters.length),
  ];

  // Sample beginning & end chapters so identical EPUBs always hash identically even if filenames differ
  const pickIndices = new Set([0, 1, Math.floor(chapters.length / 2), chapters.length - 1]);
  for (const idx of [...pickIndices].sort((a, b) => a - b)) {
    const ch = chapters[idx];
    if (!ch || !ch.paragraphs) continue;
    const paras = ch.paragraphs.slice(0, 6).map((p) => normText(p.text || '').slice(0, 100));
    sampleParts.push(`${idx}:${ch.paragraphs.length}:${paras.join('|')}`);
  }

  const payload = sampleParts.join('\n');

  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    try {
      const buf = new TextEncoder().encode(payload);
      const digest = await crypto.subtle.digest('SHA-256', buf);
      const bytes = new Uint8Array(digest).slice(0, 8);
      const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
      return `fp_${hex}`;
    } catch {}
  }
  return `fp_${fallbackHash64(payload)}`;
}
