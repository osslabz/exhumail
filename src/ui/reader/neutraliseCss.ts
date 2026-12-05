export interface NeutralCss {
  css: string;
  /** What was dropped: distinct remote URLs, or the dropped text where no URL can be read. */
  heldBack: string[];
}

// Functions that can make the browser fetch something. The CSSOM serialises every URL as `url("…")`.
const FETCHING_FUNCTION =
  /(?:url|src|image|image-set|cross-fade|element|paint|attr)\s*\(/i;
const URL_OPENER = 'url(';
// The engine keeps the text of substitution functions as written. Escapes and comments are what
// the string scanner below cannot read, so they count as unnormalised too.
const UNNORMALISED_VALUE =
  /(?:var|env|attr|if|inherit)\s*\(|--[^\s(]*\(|\/\*|\\/i;
// Canonical text quotes strings with `"`; a `'` outside one is raw text the scanner cannot read.
const SINGLE_QUOTE = "'";
const CSS_ESCAPE = /\\/;
const LINE_BREAK = /[\n\r\f]/;
// `//` also occurs inside base64, never after a word character, `+`, `/` or `=`.
const REMOTE_URL = /https?:\/\/[^\s"'(),\\]+|(?<![\w+/=.-])\/\/[^\s"'(),\\]+/gi;
const DATA_SCHEME = /^data:/i;
// Their value is raw text that a later `var()` can turn into any of the above.
const CUSTOM_PROPERTY_PREFIX = '--';
const OPAQUE_CUSTOM_VALUE = /\\|url|src|image|cross-fade|element|paint|attr/i;
// WebKit reuses the parsed contents of identical sheet text, including what we deleted from it,
// which would hide the URLs from the count on a second pass.
let parseCount = 0;
const FONT_FACE_SOURCE = 'src';
const FONT_FACE_RULE = 'CSSFontFaceRule';
// Anything else, including rules no engine knows yet, is deleted: `@function` defaults and
// `@property` initial values hold arbitrary values that no declaration check sees.
const ALLOWED_RULES = new Set([
  'CSSStyleRule',
  'CSSMediaRule',
  'CSSSupportsRule',
  'CSSLayerBlockRule',
  'CSSLayerStatementRule',
  'CSSContainerRule',
  'CSSScopeRule',
  'CSSStartingStyleRule',
  'CSSKeyframesRule',
  'CSSKeyframeRule',
  FONT_FACE_RULE,
  'CSSNamespaceRule',
  'CSSPageRule',
  'CSSMarginRule',
  'CSSNestedDeclarations',
]);

/** Whether raw CSS text could fetch: it names a fetching function, or an escape could hide one. */
export function mayFetch(text: string): boolean {
  return CSS_ESCAPE.test(text) || FETCHING_FUNCTION.test(text);
}

/** Adds what a dropped text could have fetched: its remote URLs, or the text when none is readable. */
export function holdBack(text: string, held: Set<string>): void {
  const urls = text.match(REMOTE_URL) ?? [];
  if (urls.length > 0) urls.forEach((url) => held.add(url));
  else if (mayFetch(text)) held.add(text);
}

/** Index after the double-quoted string that opens at `start`, or -1 if the tokenizer may read it otherwise. */
function endOfString(value: string, start: number): number {
  if (value.charAt(start) !== '"') return -1;
  for (let index = start + 1; index < value.length; index++) {
    const character = value.charAt(index);
    if (character === '"') return index + 1;
    if (character === '\\' || LINE_BREAK.test(character)) return -1;
  }
  return -1;
}

/**
 * Reads strings and `url(` as the tokenizer does and returns the value without its
 * `url("data:…")` tokens; undefined when it holds another url token or a string it cannot read.
 */
function withoutDataUrls(value: string): string | undefined {
  let rest = '';
  let index = 0;
  while (index < value.length) {
    const opensUrl =
      value.slice(index, index + URL_OPENER.length).toLowerCase() ===
      URL_OPENER;
    if (opensUrl) {
      const stringStart = index + URL_OPENER.length;
      const stringEnd = endOfString(value, stringStart);
      const closed = stringEnd !== -1 && value.charAt(stringEnd) === ')';
      if (!closed || !DATA_SCHEME.test(value.slice(stringStart + 1))) {
        return undefined;
      }
      index = stringEnd + 1;
    } else if (value.charAt(index) === '"') {
      const stringEnd = endOfString(value, index);
      if (stringEnd === -1) return undefined;
      rest += value.slice(index, stringEnd);
      index = stringEnd;
    } else if (value.charAt(index) === SINGLE_QUOTE) {
      return undefined;
    } else {
      rest += value.charAt(index);
      index++;
    }
  }
  return rest;
}

/** Whether a declaration, as the CSSOM serialises it, could fetch a non-`data:` resource. */
export function referencesFetch(property: string, value: string): boolean {
  if (property.startsWith(CUSTOM_PROPERTY_PREFIX)) {
    return OPAQUE_CUSTOM_VALUE.test(value);
  }
  if (UNNORMALISED_VALUE.test(value)) return mayFetch(value);
  const rest = withoutDataUrls(value);
  return rest === undefined || mayFetch(rest);
}

function propertiesOf(style: CSSStyleDeclaration): string[] {
  return Array.from({ length: style.length }, (_, index) => style.item(index));
}

function inertStyle(css: string): CSSStyleDeclaration {
  const inert = window.document.implementation.createHTMLDocument('');
  const element = inert.createElement('div');
  element.setAttribute('style', css);
  return element.style;
}

/** The declarations of `declared` that set the pending longhands, as text. */
function pendingShorthands(
  declared: string,
  pending: readonly string[],
): string {
  const scratch = inertStyle(declared);
  for (const property of propertiesOf(scratch)) {
    if (!pending.includes(property)) scratch.removeProperty(property);
  }
  return scratch.cssText;
}

/** Drops every declaration that could fetch a non-`data:` resource. */
function filterDeclarations(
  style: CSSStyleDeclaration,
  held: Set<string>,
): void {
  const declared = style.cssText;
  const pending: string[] = [];
  for (const property of propertiesOf(style)) {
    const value = style.getPropertyValue(property);
    // An empty value is a shorthand waiting for var(), which could hide a URL.
    const isPending = value === '';
    if (!isPending && !referencesFetch(property, value)) continue;
    style.removeProperty(property);
    if (isPending) pending.push(property);
    else holdBack(value, held);
  }
  if (pending.length > 0) {
    holdBack(pendingShorthands(declared, pending), held);
  }
}

function ruleTypeOf(rule: CSSRule): string {
  return Object.prototype.toString.call(rule).slice('[object '.length, -1);
}

function hasRules(rule: CSSRule): rule is CSSGroupingRule {
  return 'cssRules' in rule;
}

function hasStyle(rule: CSSRule): rule is CSSStyleRule {
  return 'style' in rule;
}

function filterRules(
  parent: CSSStyleSheet | CSSGroupingRule,
  held: Set<string>,
): void {
  for (let index = parent.cssRules.length - 1; index >= 0; index--) {
    const rule = parent.cssRules.item(index);
    if (!rule) continue;
    const type = ruleTypeOf(rule);
    if (!ALLOWED_RULES.has(type)) {
      holdBack(rule.cssText, held);
      parent.deleteRule(index);
      continue;
    }
    if (hasStyle(rule)) filterDeclarations(rule.style, held);
    if (hasRules(rule)) filterRules(rule, held);
    if (
      type === FONT_FACE_RULE &&
      hasStyle(rule) &&
      rule.style.getPropertyValue(FONT_FACE_SOURCE) === ''
    ) {
      parent.deleteRule(index);
    }
  }
}

/**
 * Re-serialises a style sheet from the browser's own CSS parser, without declarations that
 * could fetch a non-`data:` resource and without `@import`. Undefined when the browser cannot
 * parse it, so the caller drops the sheet.
 */
export function neutraliseStyleSheet(css: string): NeutralCss | undefined {
  try {
    const sheet = new window.CSSStyleSheet();
    // A constructed sheet never loads anything and ignores @import.
    sheet.replaceSync(`/*${parseCount++}*/${css}`);
    const held = new Set<string>();
    filterRules(sheet, held);
    const serialised = Array.from(sheet.cssRules, (rule) => rule.cssText);
    return { css: serialised.join('\n'), heldBack: [...held] };
  } catch {
    return undefined;
  }
}

/** The same for the value of a `style` attribute. */
export function neutraliseDeclarations(css: string): NeutralCss | undefined {
  try {
    const style = inertStyle(css);
    const held = new Set<string>();
    filterDeclarations(style, held);
    return { css: style.cssText, heldBack: [...held] };
  } catch {
    return undefined;
  }
}

/**
 * The `background-image` declaration for an image URL, as the browser's CSS parser serialises
 * it; empty when the value does not parse as one `background-image` or no parser is available.
 */
export function backgroundImageDeclaration(url: string): string {
  try {
    const style = inertStyle('');
    const quoted = url.replace(/["\\]/g, encodeURIComponent);
    style.backgroundImage = `url("${quoted}")`;
    return style.cssText;
  } catch {
    return '';
  }
}
