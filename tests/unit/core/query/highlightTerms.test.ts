import { describe, expect, it } from 'vitest';
import {
  findHighlightRanges,
  highlightTermsOf,
} from '../../../../src/core/query/highlightTerms';
import { parseQuery } from '../../../../src/core/query/parseQuery';

describe('highlightTermsOf', () => {
  it('takes positive free-text and subject terms', () => {
    const { ast } = parseQuery(
      'rech* from:alice -urgent subject:report "quarterly report"',
    );
    expect(highlightTermsOf(ast)).toEqual([
      'rech',
      'report',
      'quarterly report',
    ]);
  });

  it('normalises to NFC and drops duplicates', () => {
    const { ast } = parseQuery('Mu\u0308ller Müller');
    expect(highlightTermsOf(ast)).toEqual(['Müller']);
  });
});

describe('findHighlightRanges', () => {
  it('ignores case and diacritics', () => {
    expect(findHighlightRanges('Jürgen MÜLLER', ['muller'])).toEqual([
      { start: 7, end: 13 },
    ]);
    expect(findHighlightRanges('Mu\u0308ller', ['müller'])).toEqual([
      { start: 0, end: 7 },
    ]);
  });

  it('covers a combining mark that follows the last matched letter', () => {
    expect(findHighlightRanges('mu\u0308 x', ['mu'])).toEqual([
      { start: 0, end: 3 },
    ]);
  });

  it('finds a long term inside a compound', () => {
    expect(findHighlightRanges('Stromrechnung', ['rechnung'])).toEqual([
      { start: 5, end: 13 },
    ]);
  });

  it('matches a short term only at a word start', () => {
    expect(findHighlightRanges('Bananen an', ['an'])).toEqual([
      { start: 8, end: 10 },
    ]);
  });

  it('merges overlapping ranges', () => {
    expect(findHighlightRanges('abcdef', ['abcd', 'cdef'])).toEqual([
      { start: 0, end: 6 },
    ]);
  });

  it('keeps offsets in the original text across astral characters', () => {
    expect(findHighlightRanges('😀 Rechnung', ['rechnung'])).toEqual([
      { start: 3, end: 11 },
    ]);
  });

  it('returns nothing without terms', () => {
    expect(findHighlightRanges('anything', [])).toEqual([]);
    expect(findHighlightRanges('anything', [''])).toEqual([]);
    expect(findHighlightRanges(' a\tb', [' ', '\t'])).toEqual([]);
  });

  it('folds a large text in linear time', () => {
    const text = 'Lorem ipsum dolor sit amet, Müller Rechnung 2020. '.repeat(
      36_000,
    );
    const started = performance.now();
    const ranges = findHighlightRanges(text, ['rechnung', 'muller']);
    expect(performance.now() - started).toBeLessThan(500);
    expect(ranges).toHaveLength(72_000);
  });
});
