export interface NeutralCss {
  css: string;
  /** Declarations dropped because they reference a remote URL. */
  remoteUrls: number;
}

// Functions that can make the browser fetch something. The CSSOM serialises every URL as `url("…")`.
const FETCHING_FUNCTION =
  /(?:url|src|image|image-set|cross-fade|element|paint|attr)\s*\(/i;
const DATA_URL_FUNCTION = /url\("data:(?:[^"\\]|\\.)*"\)/gi;
const REMOTE_REFERENCE = /https?:|\/\//i;
// Their value is raw text that a later `var()` can turn into any of the above.
const CUSTOM_PROPERTY_PREFIX = '--';
const OPAQUE_CUSTOM_VALUE = /\\|url|src|image|cross-fade|element|paint|attr/i;
const FONT_FACE_SOURCE = 'src';
const KEPT_BARE_RULES = new Set(['CSSNamespaceRule', 'CSSLayerStatementRule']);

function referencesFetch(property: string, value: string): boolean {
  if (property.startsWith(CUSTOM_PROPERTY_PREFIX)) {
    return OPAQUE_CUSTOM_VALUE.test(value);
  }
  return FETCHING_FUNCTION.test(value.replace(DATA_URL_FUNCTION, ''));
}

/** Drops every declaration that could fetch a non-`data:` resource. Returns how many held a remote URL. */
function filterDeclarations(style: CSSStyleDeclaration): number {
  const properties = Array.from({ length: style.length }, (_, index) =>
    style.item(index),
  );
  let remoteUrls = 0;
  for (const property of properties) {
    const value = style.getPropertyValue(property);
    // An empty value is a shorthand waiting for var(), which could hide a URL.
    if (value === '' || referencesFetch(property, value)) {
      style.removeProperty(property);
      if (REMOTE_REFERENCE.test(value)) remoteUrls++;
    }
  }
  return remoteUrls;
}

function hasRules(rule: CSSRule): rule is CSSGroupingRule {
  return 'cssRules' in rule;
}

function hasStyle(rule: CSSRule): rule is CSSStyleRule {
  return 'style' in rule;
}

function isFontFace(rule: CSSRule): boolean {
  return rule.constructor.name === 'CSSFontFaceRule';
}

function filterRules(parent: CSSStyleSheet | CSSGroupingRule): number {
  let remoteUrls = 0;
  for (let index = parent.cssRules.length - 1; index >= 0; index--) {
    const rule = parent.cssRules.item(index);
    if (!rule) continue;
    const known =
      hasRules(rule) ||
      hasStyle(rule) ||
      KEPT_BARE_RULES.has(rule.constructor.name);
    if (!known) {
      parent.deleteRule(index);
      continue;
    }
    if (hasStyle(rule)) remoteUrls += filterDeclarations(rule.style);
    if (hasRules(rule)) remoteUrls += filterRules(rule);
    if (
      isFontFace(rule) &&
      hasStyle(rule) &&
      rule.style.getPropertyValue(FONT_FACE_SOURCE) === ''
    ) {
      parent.deleteRule(index);
    }
  }
  return remoteUrls;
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
    sheet.replaceSync(css);
    const remoteUrls = filterRules(sheet);
    const serialised = Array.from(sheet.cssRules, (rule) => rule.cssText);
    return { css: serialised.join('\n'), remoteUrls };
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
    const remoteUrls = filterDeclarations(element.style);
    return { css: element.style.cssText, remoteUrls };
  } catch {
    return undefined;
  }
}
