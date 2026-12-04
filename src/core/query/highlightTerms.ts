import { textSearchOf } from '../ftsText';
import { elementAt } from '../indexedAccess';
import type { QueryAst } from './ast';

export interface TextRange {
  start: number;
  end: number;
}

/** Terms shorter than this match only at a word start, like the trigram index's short-term path. */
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

function foldTerm(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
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
      runEnd > offset
        ? runEnd
        : offset + ((text.codePointAt(offset) ?? 0) > 0xffff ? 2 : 1);
    const identity = runEnd > offset;
    const folded = identity
      ? text.slice(offset, end).toLowerCase()
      : foldTerm(text.slice(offset, end));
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
  const foldedTerms = terms.map(foldTerm).filter((term) => /\S/.test(term));
  if (foldedTerms.length === 0) return [];
  const { folded, pieces } = foldWithOffsets(text);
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
          start: originalStartOf(pieces, index),
          end: originalEndOf(pieces, index + term.length - 1),
        });
      }
    }
  }
  return mergeRanges(ranges);
}
