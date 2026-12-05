import DOMPurify, { type UponSanitizeAttributeHookEvent } from 'dompurify';
import {
  findHighlightRanges,
  type TextRange,
} from '../../core/query/highlightTerms';
import { allowedLinkHref } from './allowedLinkHref';
import { resolveCidUrl } from './cidImages';
import type { MessageDocumentParts } from './messageDocument';
import {
  backgroundImageDeclaration,
  holdBack,
  mayFetch,
  neutraliseDeclarations,
  neutraliseStyleSheet,
  type NeutralCss,
} from './neutraliseCss';
import { textSegments } from './textSegments';

export interface SanitizeOptions {
  allowRemoteImages: boolean;
  cidImages: ReadonlyMap<string, string>;
  highlightTerms: readonly string[];
}

export interface SanitizedHtml extends MessageDocumentParts {
  /** Every remote URL the sanitizer held back; the in-browser sanitizer tests assert it. */
  heldBackUrls: number;
  /** The part of `heldBackUrls` that the opt-in loads: image URLs only. */
  loadableImages: number;
}

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
// The whole value, nothing stripped from it: a same-document reference and an optional paint fallback.
const FRAGMENT_REFERENCE =
  /^\s*url\(\s*(?:"#[^"\\]*"|'#[^'\\]*'|#[^\s"'()\\]*)\s*\)(?:\s+(?:[a-z]+|#[0-9a-f]{3,8}))?\s*$/i;
// Density, width and height descriptors only: a parenthesis lets the browser read past a comma
// inside a URL, so it would split the candidates differently from `parseSrcset`.
const SRCSET_DESCRIPTORS =
  /^(?:[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[hwx](?:[\t\n\f\r ]+|$))*$/i;
// 16px is the default body margin (8px per side), which is outside the wrapper; the source style may still override this.
const WRAPPER_FILL = 'min-height: calc(100vh - 16px); box-sizing: border-box;';
const HEX_COLOUR = /^(?:#[0-9a-f]{3}|#?[0-9a-f]{6})$/i;
const COLOUR_NAME = /^[a-z]{3,20}$/i;
const BASE_START_TAG = /<base(?=[\t\n\f\r />])/gi;
const HTML_COMMENT_MARKERS = /^\s*<!--|-->\s*$/g;

/**
 * Chromium reports every parsed `<base>` against the app's `base-uri 'none'`, so the tag gets the name
 * of an inert head element that the sanitizer drops. Only the name changes: attributes stay the parser's job.
 * The rename also applies in raw-text contexts and attribute values.
 */
export function hideBaseElements(html: string): string {
  return html.replace(BASE_START_TAG, '<basefont');
}

function emptyResult(): SanitizedHtml {
  return { head: '', body: '', heldBackUrls: 0, loadableImages: 0 };
}

const SPACE_CODE = 0x20;
const DATA_IMAGE_URL = /^data:image\//i;
const REMOTE_IMAGE_URL = /^https?:/i;
// The URL parser reads `\` as `/`, so each of these reaches another host.
const PROTOCOL_RELATIVE_URL = /^[\\/]{2}/;
const ABSOLUTE_OR_PROTOCOL_RELATIVE_URL = /^(?:[a-z][a-z0-9+.-]*:|[\\/]{2})/i;
// Attributes whose value the browser may fetch or navigate to, other than the image and link ones.
const URL_ATTRIBUTES = new Set([
  'src',
  'action',
  'formaction',
  'data',
  'cite',
  'longdesc',
  'codebase',
  'manifest',
  'ping',
  'icon',
  'profile',
  'classid',
  'archive',
  'code',
  'lowsrc',
  'dynsrc',
]);
const LINK_TAGS = new Set(['a', 'area']);
// Their attributes never reach the output; the body keeps only its presentation, on a wrapper.
const DISCARDED_ATTRIBUTE_TAGS = new Set(['html', 'head', 'body']);
const UNMARKED_TEXT_PARENTS = new Set([
  'style',
  'title',
  'script',
  'textarea',
  'xmp',
  'noscript',
  'noembed',
  'noframes',
  'iframe',
  'plaintext',
]);

/** Removes what the URL parser ignores, so a split-up scheme is still seen. */
function compactUrl(value: string): string {
  const withoutLineBreaks = value.replace(/[\t\n\r]/g, '');
  let start = 0;
  while (
    start < withoutLineBreaks.length &&
    withoutLineBreaks.charCodeAt(start) <= SPACE_CODE
  ) {
    start++;
  }
  return withoutLineBreaks.slice(start).trimEnd();
}

function isImageAttribute(tag: string, name: string): boolean {
  return (
    name === 'background' ||
    name === 'srcset' ||
    (name === 'src' && (tag === 'img' || tag === 'input')) ||
    (name === 'poster' && tag === 'video') ||
    (isHref(name) && (tag === 'image' || tag === 'feimage'))
  );
}

/** SVG presentation attributes are CSS values, so a comment or an escape can hide a `url(`. */
function leavesDocument(value: string): boolean {
  return !FRAGMENT_REFERENCE.test(value) && mayFetch(value);
}

function isHref(name: string): boolean {
  return name === 'href' || name === 'xlink:href';
}

interface SrcsetCandidate {
  url: string;
  descriptor: string;
}

function parseSrcset(value: string): SrcsetCandidate[] {
  const candidates: SrcsetCandidate[] = [];
  let index = 0;
  while (index < value.length) {
    while (/[\s,]/.test(value.charAt(index))) index++;
    const urlStart = index;
    while (index < value.length && !/\s/.test(value.charAt(index))) index++;
    const token = value.slice(urlStart, index);
    if (token === '') break;
    if (token.endsWith(',')) {
      candidates.push({ url: token.replace(/,+$/, ''), descriptor: '' });
      continue;
    }
    const descriptorStart = index;
    while (index < value.length && value.charAt(index) !== ',') index++;
    candidates.push({
      url: token,
      descriptor: value.slice(descriptorStart, index).trim(),
    });
  }
  return candidates;
}

class ImagePolicy {
  private readonly held = new Set<string>();
  private readonly heldImages = new Set<string>();
  private bodyDeclarations: string[] = [];

  get heldBackUrls(): number {
    return this.held.size;
  }

  get loadableImages(): number {
    return this.heldImages.size;
  }

  /** The declarations that stand in for the presentational attributes of the source body. */
  get bodyStyle(): string {
    return this.bodyDeclarations.join(' ');
  }

  constructor(private readonly options: SanitizeOptions) {}

  /** The URL to keep, or undefined to drop the attribute. */
  imageUrl(value: string): string | undefined {
    const url = compactUrl(value);
    if (DATA_IMAGE_URL.test(url)) return url;
    const cid = resolveCidUrl(url, this.options.cidImages);
    if (cid !== undefined) return cid;
    if (REMOTE_IMAGE_URL.test(url)) {
      if (this.options.allowRemoteImages) return url;
      this.held.add(url);
      this.heldImages.add(url);
    } else if (PROTOCOL_RELATIVE_URL.test(url)) {
      this.held.add(url);
    }
    return undefined;
  }

  srcset(value: string): string | undefined {
    const candidates = parseSrcset(value);
    if (
      !candidates.every(({ descriptor }) => SRCSET_DESCRIPTORS.test(descriptor))
    ) {
      holdBack(value, this.held);
      return undefined;
    }
    const kept: string[] = [];
    for (const { url, descriptor } of candidates) {
      const allowed = this.imageUrl(url);
      if (allowed !== undefined) {
        kept.push(descriptor === '' ? allowed : `${allowed} ${descriptor}`);
      }
    }
    return kept.length === 0 ? undefined : kept.join(', ');
  }

  /** Keeps `bgcolor`, `text` and `style` of the body, which the output otherwise drops with the element. */
  bodyAttribute(event: UponSanitizeAttributeHookEvent): void {
    const { attrName: name, attrValue: value } = event;
    const colour = value.trim();
    const isColour = HEX_COLOUR.test(colour) || COLOUR_NAME.test(colour);
    if (name === 'bgcolor' && isColour) {
      this.bodyDeclarations.unshift(`background-color: ${cssColour(colour)};`);
    } else if (name === 'text' && isColour) {
      this.bodyDeclarations.unshift(`color: ${cssColour(colour)};`);
    } else if (name === 'background') {
      this.bodyBackground(value);
    } else if (name === 'style') {
      const css = this.counted(neutraliseDeclarations(value));
      if (css !== undefined) this.bodyDeclarations.push(css);
    }
  }

  /** Only data and cid images, which need no request; a remote one is counted, never loaded. */
  private bodyBackground(value: string): void {
    const url = compactUrl(value);
    const image = DATA_IMAGE_URL.test(url)
      ? url
      : resolveCidUrl(url, this.options.cidImages);
    if (image !== undefined) {
      const declaration = backgroundImageDeclaration(image);
      if (declaration !== '') this.bodyDeclarations.unshift(declaration);
    } else if (REMOTE_IMAGE_URL.test(url) || PROTOCOL_RELATIVE_URL.test(url)) {
      this.held.add(url);
    }
  }

  attribute(
    node: Element,
    event: UponSanitizeAttributeHookEvent,
    tag: string,
  ): void {
    const { attrName: name, attrValue: value } = event;
    if (name === 'style') {
      const neutral = this.counted(neutraliseDeclarations(value));
      if (neutral === undefined) event.keepAttr = false;
      else event.attrValue = neutral;
    } else if (isImageAttribute(tag, name)) {
      const vetted =
        name === 'srcset' ? this.srcset(value) : this.imageUrl(value);
      if (vetted === undefined) {
        event.keepAttr = false;
        return;
      }
      // Kept without DOMPurify's own check, which refuses data URLs on most tags;
      // the value is already vetted, and the hook's value is not written back in this case.
      event.attrValue = vetted;
      event.forceKeepAttr = true;
      const attribute = node.getAttributeNode(name);
      if (attribute) attribute.value = vetted;
    } else if (isHref(name)) {
      // Other elements lose it, since Firefox and WebKit follow a MathML href without target or rel.
      const href = LINK_TAGS.has(tag) ? allowedLinkHref(value) : undefined;
      if (href === undefined) event.keepAttr = false;
      else event.attrValue = href;
    } else if (
      URL_ATTRIBUTES.has(name) &&
      ABSOLUTE_OR_PROTOCOL_RELATIVE_URL.test(compactUrl(value))
    ) {
      event.keepAttr = false;
    } else if (node.namespaceURI === SVG_NAMESPACE && leavesDocument(value)) {
      holdBack(value, this.held);
      event.keepAttr = false;
    }
  }

  /** The sheet text without comment markers, neutralised; undefined when it cannot be kept. */
  styleSheet(text: string): string | undefined {
    return this.counted(
      neutraliseStyleSheet(text.replace(HTML_COMMENT_MARKERS, '')),
    );
  }

  private counted(neutral: NeutralCss | undefined): string | undefined {
    neutral?.heldBack.forEach((reference) => this.held.add(reference));
    return neutral?.css;
  }
}

function cssColour(colour: string): string {
  return /^[0-9a-f]{6}$/i.test(colour) ? `#${colour}` : colour;
}

function wrapBody(body: HTMLElement, style: string): void {
  if (style === '') return;
  const wrapper = body.ownerDocument.createElement('div');
  wrapper.setAttribute('style', `${WRAPPER_FILL} ${style}`);
  wrapper.append(...body.childNodes);
  body.append(wrapper);
}

function markTerms(body: HTMLElement, terms: readonly string[]): void {
  if (terms.length === 0) return;
  const document = body.ownerDocument;
  const walker = document.createTreeWalker(body, window.NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (
      !parent ||
      (parent.namespaceURI === HTML_NAMESPACE &&
        !UNMARKED_TEXT_PARENTS.has(parent.nodeName.toLowerCase()))
    ) {
      textNodes.push(node as Text);
    }
  }
  for (const node of textNodes) {
    const ranges: TextRange[] = findHighlightRanges(node.data, terms);
    if (ranges.length === 0) continue;
    const fragment = document.createDocumentFragment();
    for (const { text, marked } of textSegments(node.data, ranges)) {
      if (marked) {
        const mark = document.createElement('mark');
        mark.textContent = text;
        fragment.append(mark);
      } else {
        fragment.append(text);
      }
    }
    node.replaceWith(fragment);
  }
}

/** Sanitises untrusted message HTML for the sandboxed frame. Needs a DOM (`window`). */
export function sanitizeMessageHtml(
  html: string,
  options: SanitizeOptions,
): SanitizedHtml {
  if (html === '') return emptyResult();
  const purify = DOMPurify(window);
  if (!purify.isSupported) {
    throw new Error('This browser cannot sanitise message HTML.');
  }
  const policy = new ImagePolicy(options);
  purify.addHook('uponSanitizeElement', (node, event) => {
    // DOMPurify removes a childless element whose markup holds `<`, which a comment child adds;
    // it would take a text-only `body` with it: https://github.com/cure53/DOMPurify/pull/1759
    for (const child of [...node.childNodes]) {
      if (child.nodeType === window.Node.COMMENT_NODE) child.remove();
    }
    if (event.tagName !== 'style') return;
    const css = policy.styleSheet(node.textContent ?? '');
    if (css === undefined) (node as Element).remove();
    else node.textContent = css;
  });
  purify.addHook('uponSanitizeAttribute', (node, event) => {
    const tag = node.nodeName.toLowerCase();
    if (tag === 'body') policy.bodyAttribute(event);
    else if (!DISCARDED_ATTRIBUTE_TAGS.has(tag))
      policy.attribute(node, event, tag);
  });
  purify.addHook('afterSanitizeAttributes', (node) => {
    if (
      LINK_TAGS.has(node.nodeName.toLowerCase()) &&
      (node.hasAttribute('href') || node.hasAttribute('xlink:href'))
    ) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
  // DOMPurify returns null when nothing was parsed, and may remove `head` or `body`.
  const root: Element | null = purify.sanitize(hideBaseElements(html), {
    WHOLE_DOCUMENT: true,
    RETURN_DOM: true,
  });
  const head: HTMLHeadElement | null = root?.ownerDocument.head ?? null;
  const body: HTMLElement | null = root?.ownerDocument.body ?? null;
  if (body) {
    markTerms(body, options.highlightTerms);
    wrapBody(body, policy.bodyStyle);
  }
  return {
    head: [...(head?.querySelectorAll('style') ?? [])]
      .map((style) => style.outerHTML)
      .join(''),
    body: body?.innerHTML ?? '',
    heldBackUrls: policy.heldBackUrls,
    loadableImages: policy.loadableImages,
  };
}
