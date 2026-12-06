import DOMPurify, { type UponSanitizeAttributeHookEvent } from 'dompurify';
import {
  findHighlightRanges,
  type TextRange,
} from '../../core/query/highlightTerms';
import { allowedLinkHref } from './allowedLinkHref';
import { resolveCidUrl } from './cidImages';
import {
  BLOCKED_IMAGE_ATTRIBUTE,
  type MessageDocumentParts,
  type TextDirection,
} from './messageDocument';
import {
  backgroundImageDeclaration,
  holdBack,
  mayFetch,
  neutralizeDeclarations,
  neutralizeStyleSheet,
  type NeutralCss,
} from './neutralizeCss';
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
// Descriptors only: with a parenthesis the browser reads past a comma in a URL and splits unlike `parseSrcset`.
const SRCSET_DESCRIPTORS =
  /^(?:[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[hwx](?:[\t\n\f\r ]+|$))*$/i;
const HEX_COLOR = /^(?:#[0-9a-f]{3}|#?[0-9a-f]{6})$/i;
const COLOR_NAME = /^[a-z]{3,20}$/i;
// Matches in raw text and attribute values too, which a later parse could turn into elements; only the name changes.
const BASE_START_TAG = /<base(?=[\t\n\f\r />])/gi;
const HTML_COMMENT_MARKERS = /^\s*<!--|-->\s*$/g;

/** Renames `<base>` to an inert tag the sanitizer drops, since Chromium reports each one against `base-uri 'none'`. */
export function hideBaseElements(html: string): string {
  return html.replace(BASE_START_TAG, '<basefont');
}

function emptyResult(): SanitizedHtml {
  return {
    head: '',
    body: '',
    bodyStyle: '',
    direction: '',
    heldBackUrls: 0,
    loadableImages: 0,
  };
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
// Their attributes never reach the output; the frame carries the body's presentation and the text direction.
const DISCARDED_ATTRIBUTE_TAGS = new Set(['html', 'head', 'body']);
const TEXT_DIRECTIONS: readonly string[] = ['ltr', 'rtl', 'auto'];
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

function namesImageSource(node: Element): boolean {
  return (
    node.nodeName.toLowerCase() === 'img' &&
    (node.hasAttribute('src') || node.hasAttribute('srcset'))
  );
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

function isTextDirection(value: string): value is TextDirection {
  return TEXT_DIRECTIONS.includes(value);
}

/** The direction a `dir` value names, or undefined for a value the sanitizer does not keep. */
function textDirection(value: string): TextDirection | undefined {
  const direction = value.trim().toLowerCase();
  return isTextDirection(direction) ? direction : undefined;
}

class ImagePolicy {
  private readonly held = new Set<string>();
  private readonly heldImages = new Set<string>();
  private bodyDeclarations: string[] = [];
  private htmlDirection: TextDirection | undefined;
  private bodyDirection: TextDirection | undefined;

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

  get direction(): TextDirection | '' {
    return this.bodyDirection ?? this.htmlDirection ?? '';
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

  /** Keeps `dir` of the html element, which the output otherwise drops with the element. */
  htmlAttribute(event: UponSanitizeAttributeHookEvent): void {
    if (event.attrName === 'dir') {
      this.htmlDirection = textDirection(event.attrValue);
    }
  }

  /** Keeps `bgcolor`, `text`, `style` and `dir` of the body, which the output otherwise drops with the element. */
  bodyAttribute(event: UponSanitizeAttributeHookEvent): void {
    const { attrName: name, attrValue: value } = event;
    const color = value.trim();
    const isColor = HEX_COLOR.test(color) || COLOR_NAME.test(color);
    if (name === 'bgcolor' && isColor) {
      this.bodyDeclarations.unshift(`background-color: ${cssColor(color)};`);
    } else if (name === 'text' && isColor) {
      this.bodyDeclarations.unshift(`color: ${cssColor(color)};`);
    } else if (name === 'background') {
      this.bodyBackground(value);
    } else if (name === 'style') {
      const css = this.counted(neutralizeDeclarations(value));
      if (css !== undefined) this.bodyDeclarations.push(css);
    } else if (name === 'dir') {
      this.bodyDirection = textDirection(value);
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
      const neutral = this.counted(neutralizeDeclarations(value));
      if (neutral === undefined) event.keepAttr = false;
      else event.attrValue = neutral;
    } else if (isImageAttribute(tag, name)) {
      const vetted =
        name === 'srcset' ? this.srcset(value) : this.imageUrl(value);
      if (vetted === undefined) {
        event.keepAttr = false;
        return;
      }
      // Forced past DOMPurify's own check, which refuses data URLs on most tags; the value is vetted.
      event.attrValue = vetted;
      event.forceKeepAttr = true;
      const attribute = node.getAttributeNode(name);
      // DOMPurify does not write the hook's value back for a forced attribute.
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

  /** The sheet text without comment markers, neutralized; undefined when it cannot be kept. */
  styleSheet(text: string): string | undefined {
    return this.counted(
      neutralizeStyleSheet(text.replace(HTML_COMMENT_MARKERS, '')),
    );
  }

  private counted(neutral: NeutralCss | undefined): string | undefined {
    neutral?.heldBack.forEach((reference) => this.held.add(reference));
    return neutral?.css;
  }
}

function cssColor(color: string): string {
  return /^[0-9a-f]{6}$/i.test(color) ? `#${color}` : color;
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

/** Sanitizes untrusted message HTML for the sandboxed frame. Needs a DOM (`window`). */
export function sanitizeMessageHtml(
  html: string,
  options: SanitizeOptions,
): SanitizedHtml {
  if (html === '') return emptyResult();
  const purify = DOMPurify(window);
  if (!purify.isSupported) {
    throw new Error('This browser cannot sanitize message HTML.');
  }
  const policy = new ImagePolicy(options);
  purify.addHook('uponSanitizeElement', (node, event) => {
    // DOMPurify drops a text-only element whose comment child adds a `<`: https://github.com/cure53/DOMPurify/pull/1759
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
    // Only the sanitizer marks an image as blocked, so the mail cannot style its own images that way.
    if (event.attrName === BLOCKED_IMAGE_ATTRIBUTE) event.keepAttr = false;
    else if (tag === 'body') policy.bodyAttribute(event);
    else if (tag === 'html') policy.htmlAttribute(event);
    else if (!DISCARDED_ATTRIBUTE_TAGS.has(tag))
      policy.attribute(node, event, tag);
  });
  // Noted before the attribute checks, which may drop every source an image had.
  const imagesWithSource = new WeakSet<Element>();
  purify.addHook('beforeSanitizeAttributes', (node) => {
    if (namesImageSource(node)) imagesWithSource.add(node);
  });
  purify.addHook('afterSanitizeAttributes', (node) => {
    if (imagesWithSource.has(node) && !namesImageSource(node)) {
      node.setAttribute(BLOCKED_IMAGE_ATTRIBUTE, '');
    }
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
  if (body) markTerms(body, options.highlightTerms);
  return {
    head: [...(head?.querySelectorAll('style') ?? [])]
      .map((style) => style.outerHTML)
      .join(''),
    body: body?.innerHTML ?? '',
    bodyStyle: policy.bodyStyle,
    direction: policy.direction,
    heldBackUrls: policy.heldBackUrls,
    loadableImages: policy.loadableImages,
  };
}
