/**
 * Fault-tolerant XHTML / XML parsing for real-world and bilingual EPUBs.
 */

export const XHTML_NS = 'http://www.w3.org/1999/xhtml';

const HTML_ENTITIES = [
  [/&nbsp;/g, '&#160;'],
  [/&copy;/g, '&#169;'],
  [/&hellip;/g, '&#8230;'],
  [/&mdash;/g, '&#8212;'],
  [/&ndash;/g, '&#8211;'],
  [/&lsquo;/g, '&#8216;'],
  [/&rsquo;/g, '&#8217;'],
  [/&ldquo;/g, '&#8220;'],
  [/&rdquo;/g, '&#8221;'],
];

const RE_CLOSE_BR = /<\/br\s*>/gi;
const RE_OPEN_BR = /<br((?:\s[^<>]*?)?)(?<!\/)>/gi;
const RE_BAD_AMP = /&(?!(?:#\d+|#x[0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);)/g;

const dec = new TextDecoder('utf-8', { fatal: false });

function hasParserError(doc) {
  return doc.getElementsByTagName('parsererror').length > 0;
}

function repairXmlString(str) {
  let fixed = str
    .replace(RE_CLOSE_BR, '')
    .replace(RE_OPEN_BR, '<br$1/>')
    .replace(RE_BAD_AMP, '&amp;');
  for (const [re, rep] of HTML_ENTITIES) {
    fixed = fixed.replace(re, rep);
  }
  return fixed;
}

export function parseXhtml(bytesOrStr) {
  const raw = typeof bytesOrStr === 'string' ? bytesOrStr : dec.decode(bytesOrStr);
  const parser = new DOMParser();

  let doc = parser.parseFromString(raw, 'application/xhtml+xml');
  if (!hasParserError(doc)) return doc;

  const fixed = repairXmlString(raw);
  doc = parser.parseFromString(fixed, 'application/xhtml+xml');
  if (!hasParserError(doc)) return doc;

  // Fallback to forgiving HTML5 parser
  return parser.parseFromString(fixed, 'text/html');
}

export function parseXml(bytesOrStr) {
  const raw = typeof bytesOrStr === 'string' ? bytesOrStr : dec.decode(bytesOrStr);
  const parser = new DOMParser();
  let doc = parser.parseFromString(raw, 'application/xml');
  if (!hasParserError(doc)) return doc;
  const fixed = repairXmlString(raw);
  doc = parser.parseFromString(fixed, 'application/xml');
  if (!hasParserError(doc)) return doc;
  throw new Error('XML 解析失败');
}
