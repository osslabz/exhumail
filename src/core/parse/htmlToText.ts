import { capture } from '../indexedAccess';

const LATIN1_ENTITY_NAMES =
  'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(
    ' ',
  );

const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['euro', '€'],
  ['hellip', '…'],
  ['mdash', '—'],
  ['ndash', '–'],
  ['lsquo', '‘'],
  ['rsquo', '’'],
  ['ldquo', '“'],
  ['rdquo', '”'],
  ['bull', '•'],
  ['trade', '™'],
  ...LATIN1_ENTITY_NAMES.map((name, index): [string, string] => [
    name,
    String.fromCharCode(0xa0 + index),
  ]),
  ['nbsp', ' '],
]);

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'li',
  'tr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'pre',
  'table',
  'ul',
  'ol',
]);

const CELL_TAGS = new Set(['td', 'th']);

const REPLACEMENT_CHARACTER = '�';
const MAX_ENTITY_LENGTH = 32;
const TAG_NAME = /\/?([a-zA-Z][a-zA-Z0-9]*)/y;
const OPENING_QUOTE_OR_TAG_END = /=\s*["']|>/g;
const TAG_LIKE = /<[a-zA-Z/!?]/g;
const NUMERIC_ENTITY = /^#(?:(\d+)|x([0-9a-f]+))$/i;

const CLOSING_TAG_FINDERS: ReadonlyMap<string, RegExp> = new Map([
  ['script', /<\/script/gi],
  ['style', /<\/style/gi],
  ['head', /<\/head/gi],
]);

function decodeCodePoint(digits: string, radix: number): string {
  const codePoint = parseInt(digits, radix);
  const isScalarValue =
    codePoint > 0 &&
    codePoint <= 0x10ffff &&
    !(codePoint >= 0xd800 && codePoint <= 0xdfff);
  return isScalarValue
    ? String.fromCodePoint(codePoint)
    : REPLACEMENT_CHARACTER;
}

function decodeEntity(body: string): string | undefined {
  const numeric = NUMERIC_ENTITY.exec(body);
  if (numeric) {
    const [, decimal, hex] = numeric;
    if (decimal !== undefined) return decodeCodePoint(decimal, 10);
    if (hex !== undefined) return decodeCodePoint(hex, 16);
  }
  return NAMED_ENTITIES.get(body);
}

function decodeEntities(text: string): string {
  let result = '';
  let copiedUpTo = 0;
  let ampersand = text.indexOf('&');
  while (ampersand !== -1) {
    const limit = Math.min(text.length, ampersand + 1 + MAX_ENTITY_LENGTH);
    let semicolon = ampersand + 1;
    while (semicolon < limit && text[semicolon] !== ';') semicolon++;
    const decoded =
      semicolon < limit
        ? decodeEntity(text.slice(ampersand + 1, semicolon))
        : undefined;
    if (decoded === undefined) {
      ampersand = text.indexOf('&', ampersand + 1);
      continue;
    }
    result += text.slice(copiedUpTo, ampersand) + decoded;
    copiedUpTo = semicolon + 1;
    ampersand = text.indexOf('&', copiedUpTo);
  }
  return result + text.slice(copiedUpTo);
}

function isTagStart(html: string, index: number): boolean {
  return /[a-zA-Z/!?]/.test(html[index + 1] ?? '');
}

function tidyLines(text: string): string {
  const lines: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line !== '' || (lines.length > 0 && lines[lines.length - 1] !== '')) {
      lines.push(line);
    }
  }
  return lines.join('\n').trim();
}

/** Single linear pass, no DOM: mail bodies are large and hostile. */
export function htmlToText(html: string): string {
  const parts: string[] = [];
  let atLineStart = true;
  let endsWithSpace = false;
  let headIsUnclosed = false;
  const lastTagEnd = html.lastIndexOf('>');
  // One failed quote-aware scan costs O(n); after it, plain scanning keeps the total linear.
  let honourQuotes = true;

  let nextTagLike = -1;
  // A quoted value that spans another tag is a quote that never closed.
  const quotedValueSpansTag = (from: number, to: number): boolean => {
    if (nextTagLike < from) {
      TAG_LIKE.lastIndex = from;
      nextTagLike = TAG_LIKE.exec(html)?.index ?? Infinity;
    }
    return nextTagLike < to;
  };

  /** Where plain scanning resumes after a quote-aware scan failed. */
  let plainScanFrom = 0;
  const findQuotedTagEnd = (start: number): number => {
    OPENING_QUOTE_OR_TAG_END.lastIndex = start + 1;
    for (;;) {
      const match = OPENING_QUOTE_OR_TAG_END.exec(html);
      if (!match) {
        plainScanFrom = start + 1;
        return -1;
      }
      if (match[0] === '>') return match.index;
      const valueStart = match.index + match[0].length;
      const closingQuote = html.indexOf(match[0].slice(-1), valueStart);
      if (
        closingQuote === -1 ||
        quotedValueSpansTag(valueStart, closingQuote)
      ) {
        plainScanFrom = valueStart;
        return -1;
      }
      OPENING_QUOTE_OR_TAG_END.lastIndex = closingQuote + 1;
    }
  };

  const findTagEnd = (start: number): number => {
    if (start >= lastTagEnd) return -1;
    if (honourQuotes) {
      const end = findQuotedTagEnd(start);
      if (end !== -1) return end;
      honourQuotes = false;
    } else {
      plainScanFrom = start + 1;
    }
    return html.indexOf('>', plainScanFrom);
  };

  const addText = (raw: string) => {
    let text = decodeEntities(raw).replace(/\s+/g, ' ');
    if (atLineStart || endsWithSpace) text = text.trimStart();
    if (text === '') return;
    parts.push(text);
    atLineStart = false;
    endsWithSpace = text.endsWith(' ');
  };
  const addLineBreak = () => {
    parts.push('\n');
    atLineStart = true;
    endsWithSpace = false;
  };

  let position = 0;
  while (position < html.length) {
    const tagStart = html.indexOf('<', position);
    if (tagStart === -1) {
      addText(html.slice(position));
      break;
    }
    addText(html.slice(position, tagStart));

    if (html.startsWith('<!--', tagStart)) {
      // Searching from +2 makes `<!-->` and `<!--->` empty comments, as in browsers.
      const commentEnd = html.indexOf('-->', tagStart + 2);
      if (commentEnd === -1) break;
      position = commentEnd + 3;
      continue;
    }
    if (html.startsWith('<![CDATA[', tagStart)) {
      const cdataEnd = html.indexOf(']]>', tagStart + 9);
      if (cdataEnd === -1) break;
      position = cdataEnd + 3;
      continue;
    }
    if (!isTagStart(html, tagStart)) {
      addText('<');
      position = tagStart + 1;
      continue;
    }
    const tagEnd = findTagEnd(tagStart);
    if (tagEnd === -1) {
      addText('<');
      position = tagStart + 1;
      continue;
    }
    position = tagEnd + 1;

    TAG_NAME.lastIndex = tagStart + 1;
    const nameMatch = TAG_NAME.exec(html);
    if (!nameMatch) continue;
    const name = capture(nameMatch, 1).toLowerCase();
    const isClosing = nameMatch[0].startsWith('/');

    if (name === 'br') {
      addLineBreak();
    } else if (CELL_TAGS.has(name)) {
      addText(' ');
    } else if (BLOCK_TAGS.has(name)) {
      if (!atLineStart) addLineBreak();
    } else if (!isClosing && CLOSING_TAG_FINDERS.has(name)) {
      if (name === 'head' && headIsUnclosed) continue;
      const finder = CLOSING_TAG_FINDERS.get(name)!;
      finder.lastIndex = position;
      const closing = finder.exec(html);
      const closingEnd = closing ? html.indexOf('>', closing.index) : -1;
      if (closingEnd !== -1) {
        position = closingEnd + 1;
      } else if (name === 'head') {
        headIsUnclosed = true;
      } else {
        break;
      }
    }
  }
  return tidyLines(parts.join(''));
}
