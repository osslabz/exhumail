import { elementAt } from '../../core/indexedAccess';
import {
  findHighlightRanges,
  type TextRange,
} from '../../core/query/highlightTerms';
import type { TextLink } from './plainTextLinks';

export interface TextSegment {
  text: string;
  marked: boolean;
}

/** Splits `text` at sorted, non-overlapping ranges. Empty segments are left out. */
export function textSegments(
  text: string,
  ranges: readonly TextRange[],
): TextSegment[] {
  const segments: TextSegment[] = [];
  const push = (start: number, end: number, marked: boolean): void => {
    if (end > start) segments.push({ text: text.slice(start, end), marked });
  };
  let position = 0;
  for (const range of ranges) {
    push(position, range.start, false);
    push(range.start, range.end, true);
    position = range.end;
  }
  push(position, text.length, false);
  return segments;
}

/** `text` split at the matches of `terms`, as the reader marks them. */
export function highlightSegments(
  text: string,
  terms: readonly string[],
): TextSegment[] {
  return textSegments(text, findHighlightRanges(text, terms));
}

export interface TextRun {
  readonly href: string | undefined;
  readonly segments: readonly TextSegment[];
}

/** The text in link and non-link runs, each split at the marked ranges; a mark crossing a link edge is split there. */
export function textRuns(
  text: string,
  links: readonly TextLink[],
  marks: readonly TextRange[],
): TextRun[] {
  const runs: TextRun[] = [];
  let firstMark = 0;
  const push = (start: number, end: number, href: string | undefined) => {
    if (end <= start) return;
    while (
      firstMark < marks.length &&
      elementAt(marks, firstMark).end <= start
    ) {
      firstMark++;
    }
    const runMarks: TextRange[] = [];
    for (let index = firstMark; index < marks.length; index++) {
      const mark = elementAt(marks, index);
      if (mark.start >= end) break;
      runMarks.push({
        start: Math.max(mark.start, start) - start,
        end: Math.min(mark.end, end) - start,
      });
    }
    runs.push({
      href,
      segments: textSegments(text.slice(start, end), runMarks),
    });
  };
  let position = 0;
  for (const link of links) {
    push(position, link.start, undefined);
    push(link.start, link.end, link.href);
    position = link.end;
  }
  push(position, text.length, undefined);
  return runs;
}
