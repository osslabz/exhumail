import { elementAt } from '../indexedAccess';
import type { QueryAst } from './ast';

export interface TextRange {
  start: number;
  end: number;
}

/** Terms shorter than this match only at a word start, like the trigram index's short-term path. */
const MIN_ANYWHERE_LENGTH = 3;

/** Positive free-text and subject terms, for marking matches in a message. */
export function highlightTermsOf(ast: QueryAst): string[] {
  const terms = new Set<string>();
  for (const clause of ast.clauses) {
    for (const { negated, atom } of clause) {
      if (!negated && atom.kind === 'text') {
        terms.add(atom.value.normalize('NFC'));
      }
    }
  }
  return [...terms];
}

function foldTerm(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

interface FoldedText {
  folded: string;
  /** Per UTF-16 unit of `folded`, the span of the original text it came from. */
  starts: number[];
  ends: number[];
}

function foldWithOffsets(text: string): FoldedText {
  const result: FoldedText = { folded: '', starts: [], ends: [] };
  let offset = 0;
  for (const character of text) {
    const end = offset + character.length;
    const folded = foldTerm(character);
    if (folded === '' && result.ends.length > 0) {
      // A dropped mark belongs to the letter before it.
      result.ends[result.ends.length - 1] = end;
    }
    for (let unit = 0; unit < folded.length; unit++) {
      result.starts.push(offset);
      result.ends.push(end);
    }
    result.folded += folded;
    offset = end;
  }
  return result;
}

function isWordStart(folded: string, index: number): boolean {
  return index === 0 || !/[\p{L}\p{N}]/u.test(folded.charAt(index - 1));
}

function mergeRanges(ranges: TextRange[]): TextRange[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const merged: TextRange[] = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

/** Offsets into `text` of every match of a term, ignoring case and diacritics. Sorted, merged. */
export function findHighlightRanges(
  text: string,
  terms: readonly string[],
): TextRange[] {
  const foldedTerms = terms.map(foldTerm).filter((term) => term !== '');
  if (foldedTerms.length === 0) return [];
  const { folded, starts, ends } = foldWithOffsets(text);
  const ranges: TextRange[] = [];
  for (const term of foldedTerms) {
    const anywhere = [...term].length >= MIN_ANYWHERE_LENGTH;
    for (
      let index = folded.indexOf(term);
      index !== -1;
      index = folded.indexOf(term, index + 1)
    ) {
      if (anywhere || isWordStart(folded, index)) {
        ranges.push({
          start: elementAt(starts, index),
          end: elementAt(ends, index + term.length - 1),
        });
      }
    }
  }
  return mergeRanges(ranges);
}
