import { foldCaseAndDiacritics } from '../foldCase';
import { isCjkLetter, textSearchOf, WORD_CHARACTER } from '../ftsText';
import { elementAt } from '../indexedAccess';
import type { QueryAst } from './ast';

export interface TextRange {
  start: number;
  end: number;
}

/** A term, or its first word run if it has one, shorter than this matches only at a word start, like the trigram index's short-term path; a term with word runs that begins with separators always needs one. */
const MIN_ANYWHERE_LENGTH = 3;

/** Positive free-text and subject terms the search can answer, for marking matches in a message. */
export function highlightTermsOf(ast: QueryAst): string[] {
  const terms = new Set<string>();
  for (const clause of ast.clauses) {
    for (const { negated, atom } of clause) {
      if (!negated && atom.kind === 'text') {
        const term = atom.value.normalize('NFC');
        if (textSearchOf(term) !== 'none') terms.add(term);
      }
    }
  }
  return [...terms];
}

/** A stretch of the folded text and the original text it came from. */
interface Piece {
  foldedStart: number;
  foldedLength: number;
  originalStart: number;
  /** An ASCII run keeps its length, so every unit maps to one original unit. */
  identity: boolean;
  originalEnd: number;
  /** Where the combining marks that follow the last unit end. */
  marksEnd: number;
}

interface FoldedText {
  folded: string;
  pieces: Piece[];
}

const ASCII_LIMIT = 0x80;
const WORD_RUN = new RegExp(`${WORD_CHARACTER.source}+`, 'gu');
const SEPARATOR_RUN = `(?:(?!${WORD_CHARACTER.source})[^])+`;

function codePointLengthAt(text: string, index: number): number {
  return (text.codePointAt(index) ?? 0) > 0xffff ? 2 : 1;
}

function asciiRunEnd(text: string, start: number): number {
  let end = start;
  while (end < text.length && text.charCodeAt(end) < ASCII_LIMIT) end++;
  return end;
}

/** ASCII runs are folded natively; only other characters go through `normalize`, one by one. */
function foldWithOffsets(text: string): FoldedText {
  const parts: string[] = [];
  const pieces: Piece[] = [];
  let foldedLength = 0;
  let offset = 0;
  while (offset < text.length) {
    const runEnd = asciiRunEnd(text, offset);
    const end =
      runEnd > offset ? runEnd : offset + codePointLengthAt(text, offset);
    const identity = runEnd > offset;
    const folded = identity
      ? text.slice(offset, end).toLowerCase()
      : foldCaseAndDiacritics(text.slice(offset, end));
    if (folded === '') {
      // A dropped mark belongs to the letter before it.
      const previous = pieces.at(-1);
      if (previous) previous.marksEnd = end;
    } else {
      pieces.push({
        foldedStart: foldedLength,
        foldedLength: folded.length,
        originalStart: offset,
        identity,
        originalEnd: end,
        marksEnd: end,
      });
      parts.push(folded);
      foldedLength += folded.length;
    }
    offset = end;
  }
  return { folded: parts.join(''), pieces };
}

function pieceAt(pieces: readonly Piece[], index: number): Piece {
  let low = 0;
  let high = pieces.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (elementAt(pieces, middle).foldedStart <= index) low = middle;
    else high = middle - 1;
  }
  return elementAt(pieces, low);
}

function originalStartOf(pieces: readonly Piece[], index: number): number {
  const piece = pieceAt(pieces, index);
  return piece.identity
    ? piece.originalStart + (index - piece.foldedStart)
    : piece.originalStart;
}

function originalEndOf(pieces: readonly Piece[], index: number): number {
  const piece = pieceAt(pieces, index);
  const end = piece.identity
    ? piece.originalStart + (index - piece.foldedStart) + 1
    : piece.originalEnd;
  const isLast = index === piece.foldedStart + piece.foldedLength - 1;
  return isLast ? Math.max(end, piece.marksEnd) : end;
}

function isWordStart(folded: string, index: number): boolean {
  if (index === 0) return true;
  const before = folded.charAt(index - 1);
  return (
    !WORD_CHARACTER.test(before) ||
    // Every CJK letter starts a bigram token in the word index.
    isCjkLetter(before) ||
    isCjkLetter(folded.slice(index, index + codePointLengthAt(folded, index)))
  );
}

function escapeRegExp(value: string): string {
  return value.replaceAll(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
}

function isWordEnd(folded: string, index: number): boolean {
  return (
    index === folded.length ||
    !WORD_CHARACTER.test(
      folded.slice(index, index + codePointLengthAt(folded, index)),
    )
  );
}

interface TermMatcher {
  pattern: RegExp;
  matchesAnywhere: boolean;
  /** Separators dropped from a term's end leave a whole token there, as FTS matches it. */
  endsAtWordEnd: boolean;
}

/** Like an FTS phrase, a term's runs of word characters match with any separators between them; a term without any matches as written. */
function termMatcher(foldedTerm: string): TermMatcher {
  const runs = foldedTerm.match(WORD_RUN);
  if (!runs) {
    return {
      pattern: new RegExp(escapeRegExp(foldedTerm), 'gu'),
      matchesAnywhere: [...foldedTerm].length >= MIN_ANYWHERE_LENGTH,
      endsAtWordEnd: false,
    };
  }
  const firstRun = elementAt(runs, 0);
  return {
    pattern: new RegExp(runs.map(escapeRegExp).join(SEPARATOR_RUN), 'gu'),
    matchesAnywhere:
      foldedTerm.startsWith(firstRun) &&
      [...firstRun].length >= MIN_ANYWHERE_LENGTH,
    endsAtWordEnd: !foldedTerm.endsWith(elementAt(runs, runs.length - 1)),
  };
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
  const foldedTerms = terms
    .map(foldCaseAndDiacritics)
    .filter((term) => /\S/.test(term));
  if (foldedTerms.length === 0) return [];
  const { folded, pieces } = foldWithOffsets(text);
  const ranges: TextRange[] = [];
  for (const term of foldedTerms) {
    const { pattern, matchesAnywhere, endsAtWordEnd } = termMatcher(term);
    for (
      let match = pattern.exec(folded);
      match !== null;
      match = pattern.exec(folded)
    ) {
      const index = match.index;
      const end = index + match[0].length;
      if (
        (matchesAnywhere || isWordStart(folded, index)) &&
        (!endsAtWordEnd || isWordEnd(folded, end))
      ) {
        ranges.push({
          start: originalStartOf(pieces, index),
          end: originalEndOf(pieces, end - 1),
        });
      }
      // One code point on, so overlapping matches count; a `u` pattern resumes a split surrogate pair at its start.
      pattern.lastIndex = index + codePointLengthAt(folded, index);
    }
  }
  return mergeRanges(ranges);
}
