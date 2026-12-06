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

  it('leaves out folder values', () => {
    expect(
      highlightTermsOf(parseQuery('folder:archiv in:inbox x').ast),
    ).toEqual(['x']);
  });

  it('leaves out terms the search cannot answer', () => {
    expect(highlightTermsOf(parseQuery('meeting OR !! $$$').ast)).toEqual([
      'meeting',
      '$$$',
    ]);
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

  it('does not start a word after a private-use character', () => {
    expect(findHighlightRanges('\uE000ab ab', ['ab'])).toEqual([
      { start: 4, end: 6 },
    ]);
  });

  it('starts a word after a CJK letter', () => {
    expect(findHighlightRanges('東京ab', ['ab'])).toEqual([
      { start: 2, end: 4 },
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

  it('matches a phrase across runs of separators', () => {
    expect(
      findHighlightRanges('foo  bar and foo\nbar, foo-bar', ['foo bar']),
    ).toEqual([
      { start: 0, end: 8 },
      { start: 13, end: 20 },
      { start: 22, end: 29 },
    ]);
  });

  it('matches upper-case Greek ending in sigma', () => {
    expect(findHighlightRanges('ΟΔΟΣ and οδός', ['ΟΔΟΣ'])).toEqual([
      { start: 0, end: 4 },
      { start: 9, end: 13 },
    ]);
    expect(findHighlightRanges('ΟΔΟΣ', ['οδός'])).toEqual([
      { start: 0, end: 4 },
    ]);
  });

  it('ignores separators at the ends of a term', () => {
    expect(findHighlightRanges('see (foo) and foo', ['(foo)'])).toEqual([
      { start: 5, end: 8 },
      { start: 14, end: 17 },
    ]);
  });

  it.each([
    ['c++', 'I code in c++ and accept cocoa', { start: 10, end: 11 }],
    ['(a)', '(a) banana', { start: 1, end: 2 }],
    ['e.g.', 'the green, e.g. this', { start: 11, end: 14 }],
  ])('marks %j in %j only as whole tokens', (term, text, range) => {
    expect(findHighlightRanges(text, [term])).toEqual([range]);
  });

  it('matches a term wrapped in separators only at word edges', () => {
    expect(findHighlightRanges('foo football (foo)', ['(foo)'])).toEqual([
      { start: 0, end: 3 },
      { start: 14, end: 17 },
    ]);
  });

  it('matches an untrimmed term as before', () => {
    expect(findHighlightRanges('foo football', ['foo'])).toEqual([
      { start: 0, end: 3 },
      { start: 4, end: 7 },
    ]);
    expect(findHighlightRanges('ab about cab', ['ab'])).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 5 },
    ]);
  });

  it('matches a term without word characters literally', () => {
    expect(findHighlightRanges('Price $$$ now', ['$$$'])).toEqual([
      { start: 6, end: 9 },
    ]);
  });

  it('finds overlapping matches of a term that starts with an astral character', () => {
    expect(findHighlightRanges('😀😀😀😀 x', ['😀😀😀'])).toEqual([
      { start: 0, end: 8 },
    ]);
  });

  it('matches a two-letter CJK term inside a run', () => {
    expect(findHighlightRanges('東京都庁', ['京都'])).toEqual([
      { start: 1, end: 3 },
    ]);
  });

  it('returns nothing without terms', () => {
    expect(findHighlightRanges('anything', [])).toEqual([]);
    expect(findHighlightRanges('anything', [''])).toEqual([]);
    expect(findHighlightRanges(' a\tb', [' ', '\t'])).toEqual([]);
  });
});
