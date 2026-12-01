export interface NeutralCss {
  css: string;
  /** Distinct remote URLs of everything that was dropped. */
  remoteUrls: string[];
}

// Functions that can make the browser fetch something. The CSSOM serialises every URL as `url("…")`.
const FETCHING_FUNCTION =
  /(?:url|src|image|image-set|cross-fade|element|paint|attr)\s*\(/i;
const URL_OPENER = /url\(/gi;
// The engine keeps the text of these as written, comments and strings included.
const UNNORMALISED_VALUE = /(?:var|env|attr|if)\s*\(|\/\*/i;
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

/** Whether the value names a function that can fetch a resource. Escapes are not decoded. */
export function holdsFetchingFunction(value: string): boolean {
  return FETCHING_FUNCTION.test(value);
}

/** The remote and protocol-relative URLs written in a value. */
export function remoteUrlsIn(value: string): string[] {
  return value.match(REMOTE_URL) ?? [];
}

/** Index after the double-quoted string that opens at `start`, or -1. */
function endOfString(value: string, start: number): number {
  if (value.charAt(start) !== '"') return -1;
  for (let index = start + 1; index < value.length; index++) {
    const character = value.charAt(index);
    if (character === '\\') index++;
    else if (character === '"') return index + 1;
  }
  return -1;
}

/**
 * Every `url(` in a normalised value is the engine's own `url("data:…")` form; returns the
 * rest of the value with those tokens cut out, or undefined when any other url token is there.
 */
function withoutDataUrls(value: string): string | undefined {
  let rest = '';
  let position = 0;
  for (const match of value.matchAll(URL_OPENER)) {
    if (match.index < position) continue;
    const stringStart = match.index + match[0].length;
    const stringEnd = endOfString(value, stringStart);
    const closed = stringEnd !== -1 && value.charAt(stringEnd) === ')';
    const isData = DATA_SCHEME.test(
      value.slice(stringStart + 1, stringStart + 6),
    );
    if (!closed || !isData) return undefined;
    rest += value.slice(position, match.index);
    position = stringEnd + 1;
  }
  return rest + value.slice(position);
}

function referencesFetch(property: string, value: string): boolean {
  if (property.startsWith(CUSTOM_PROPERTY_PREFIX)) {
    return OPAQUE_CUSTOM_VALUE.test(value);
  }
  if (UNNORMALISED_VALUE.test(value)) return holdsFetchingFunction(value);
  const rest = withoutDataUrls(value);
  return rest === undefined || holdsFetchingFunction(rest);
}

/** Drops every declaration that could fetch a non-`data:` resource. */
function filterDeclarations(
  style: CSSStyleDeclaration,
  held: Set<string>,
): void {
  const properties = Array.from({ length: style.length }, (_, index) =>
    style.item(index),
  );
  for (const property of properties) {
    const value = style.getPropertyValue(property);
    // An empty value is a shorthand waiting for var(), which could hide a URL.
    if (value === '' || referencesFetch(property, value)) {
      style.removeProperty(property);
      remoteUrlsIn(value).forEach((url) => held.add(url));
    }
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
      remoteUrlsIn(rule.cssText).forEach((url) => held.add(url));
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
    return { css: serialised.join('\n'), remoteUrls: [...held] };
  } catch {
    return undefined;
  }
}

/** The same for the value of a `style` attribute. */
export function neutraliseDeclarations(css: string): NeutralCss | undefined {
  try {
    const inert = window.document.implementation.createHTMLDocument('');
    const element = inert.createElement('div');
    element.setAttribute('style', css);
    const held = new Set<string>();
    filterDeclarations(element.style, held);
    return { css: element.style.cssText, remoteUrls: [...held] };
  } catch {
    return undefined;
  }
}
