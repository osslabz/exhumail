import type { TextRange } from '../../core/query/highlightTerms';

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
