const COMMENT = /\/\*[\s\S]*?(?:\*\/|$)/g;
const ESCAPE =
  /\\(?:([0-9a-f]{1,6})[ \t\n\r\f]?|([^\n\r\f0-9a-f])|(?:\r\n|[\n\r\f]))/gi;
const IMPORT_RULE = /@import/gi;
const URL_FUNCTION = /url\(/gi;
const REPLACEMENT_URL = 'url("data:,")';
// Functions that take a bare URL string, which no URL scan sees.
const URL_STRING_FUNCTION =
  /(?<![\w-])(?:-[a-z]+-)?(?:image-set|cross-fade|image|src|element|paint)\(/gi;
const REPLACEMENT_FUNCTION = 'x-blocked(';
const MAX_CODE_POINT = 0x10ffff;
const REPLACEMENT_CHARACTER = '�';

function decodeEscapes(css: string): string {
  return css.replace(
    ESCAPE,
    (_match, hex: string | undefined, character: string | undefined) => {
      if (hex === undefined) return character ?? '';
      const codePoint = Number.parseInt(hex, 16);
      const valid =
        codePoint > 0 &&
        codePoint <= MAX_CODE_POINT &&
        !(codePoint >= 0xd800 && codePoint <= 0xdfff);
      return valid ? String.fromCodePoint(codePoint) : REPLACEMENT_CHARACTER;
    },
  );
}

function isQuote(character: string | undefined): boolean {
  return character === '"' || character === "'";
}

/** Index after the string that opens at `start`, or the end of the text when it never closes. */
function skipString(css: string, start: number): number {
  const close = css.indexOf(css.charAt(start), start + 1);
  return close === -1 ? css.length : close + 1;
}

/** Index after the parenthesised block that opens at `start`. */
function skipParentheses(css: string, start: number): number {
  let index = start + 1;
  while (index < css.length && css.charAt(index) !== ')') {
    index = isQuote(css[index]) ? skipString(css, index) : index + 1;
  }
  return Math.min(index + 1, css.length);
}

/** Index after the at-rule's `;`, or at the `{` or `}` that ends a malformed one. */
function skipStatement(css: string, start: number): number {
  let index = start;
  while (index < css.length) {
    const character = css.charAt(index);
    if (character === ';') return index + 1;
    if (character === '{' || character === '}') return index;
    if (isQuote(character)) index = skipString(css, index);
    else if (character === '(') index = skipParentheses(css, index);
    else index++;
  }
  return css.length;
}

function removeImports(css: string): string {
  let result = '';
  let position = 0;
  for (const match of css.matchAll(IMPORT_RULE)) {
    if (match.index < position) continue;
    result += css.slice(position, match.index);
    position = skipStatement(css, match.index + match[0].length);
  }
  return result + css.slice(position);
}

function replaceUrls(css: string): string {
  let result = '';
  let position = 0;
  for (const match of css.matchAll(URL_FUNCTION)) {
    if (match.index < position) continue;
    const open = match.index + match[0].length - 1;
    const end = skipParentheses(css, open);
    const argument = css
      .slice(open + 1, end)
      .replace(/\)$/, '')
      .trim()
      .replace(/^["']/, '');
    result += css.slice(position, match.index);
    result += /^data:/i.test(argument)
      ? css.slice(match.index, end)
      : REPLACEMENT_URL;
    position = end;
  }
  return result + css.slice(position);
}

/**
 * Removes `@import` rules and turns every `url()` that is not a `data:` URL into an empty
 * data URL. Escapes are decoded to find them, and the decoded text is returned only when
 * something had to change.
 */
export function neutraliseCss(css: string): string {
  const decoded = decodeEscapes(css.replace(COMMENT, ''));
  const neutral = replaceUrls(removeImports(decoded)).replace(
    URL_STRING_FUNCTION,
    REPLACEMENT_FUNCTION,
  );
  return neutral === decoded ? css : neutral;
}
