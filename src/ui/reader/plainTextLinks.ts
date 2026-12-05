import { elementAt } from '../../core/indexedAccess';
import type { TextRange } from '../../core/query/highlightTerms';
import { allowedLinkHref } from './allowedLinkHref';

export interface TextLink {
  readonly start: number;
  readonly end: number;
  readonly href: string;
}

// A www host right after an @ belongs to a mail address.
const WEB_ADDRESS = /\b(?:https?:\/\/|(?<!@)www\.)[^\s<>"'`]+/giu;
// Matching only where a run of address characters starts keeps a long word from taking quadratic time.
const MAIL_ADDRESS =
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;
const TRAILING_PUNCTUATION = '.,;:!?*…”’»」';
const OPENING_BRACKETS = { ')': '(', ']': '[', '}': '{' };
// Thousands of links in one body made showing and searching it many times slower than plain text.
export const PLAIN_TEXT_LINK_LIMIT = 1000;

const countOf = (text: string, character: string): number =>
  text.split(character).length - 1;

/** The end of a web address once trailing punctuation and unmatched closing brackets are dropped. */
function webAddressEnd(candidate: string): number {
  const unmatched = new Map(
    Object.entries(OPENING_BRACKETS).map(([closing, opening]) => [
      closing,
      countOf(candidate, closing) - countOf(candidate, opening),
    ]),
  );
  let end = candidate.length;
  while (end > 0) {
    const last = candidate.charAt(end - 1);
    const excess = unmatched.get(last) ?? 0;
    if (TRAILING_PUNCTUATION.includes(last)) {
      end--;
    } else if (excess > 0) {
      end--;
      unmatched.set(last, excess - 1);
    } else {
      break;
    }
  }
  return end;
}

/** Up to PLAIN_TEXT_LINK_LIMIT URLs, www. hosts and e-mail addresses that allowedLinkHref keeps; sorted, disjoint. */
export function findTextLinks(text: string): TextLink[] {
  const links: TextLink[] = [];
  const webAddresses: TextRange[] = [];
  for (const match of text.matchAll(WEB_ADDRESS)) {
    const candidate = match[0].slice(0, webAddressEnd(match[0]));
    const start = match.index;
    const end = start + candidate.length;
    webAddresses.push({ start, end });
    const href = /^www\./iu.test(candidate)
      ? allowedLinkHref(`http://${candidate}`)
      : allowedLinkHref(candidate);
    if (href !== undefined) links.push({ start, end, href });
  }
  let web = 0;
  for (const match of text.matchAll(MAIL_ADDRESS)) {
    const start = match.index;
    const end = start + match[0].length;
    while (
      web < webAddresses.length &&
      elementAt(webAddresses, web).end <= start
    ) {
      web++;
    }
    if (web < webAddresses.length && elementAt(webAddresses, web).start < end) {
      continue;
    }
    const href = allowedLinkHref(`mailto:${match[0]}`);
    if (href !== undefined) links.push({ start, end, href });
  }
  return links
    .sort((a, b) => a.start - b.start)
    .slice(0, PLAIN_TEXT_LINK_LIMIT);
}
