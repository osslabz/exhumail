import { describe, expect, it } from 'vitest';
import { bigramCjkRuns, textSearchOf } from '../../../src/core/ftsText';

describe('textSearchOf', () => {
  it.each([
    ['rechnung', 'words'],
    ['INV-7', 'words'],
    ['東京', 'words'],
    ['$$$', 'symbols'],
    [':-)', 'symbols'],
    ['😀😀😀', 'symbols'],
    [': )', 'symbols'],
    ['!!', 'none'],
    ['😀', 'none'],
    ['👍🏽', 'none'],
    ['   ', 'none'],
    ['', 'none'],
  ])('searches %j by %s', (value, expected) => {
    expect(textSearchOf(value)).toBe(expected);
  });
});

describe('bigramCjkRuns', () => {
  it.each([
    ['東京都庁', ' 東京 京都 都庁 '],
    ['東', ' 東 '],
    ['abc東京def', 'abc 東京 def'],
    ['ラーメン', ' ラー ーメ メン '],
    ['한국어 문서', ' 한국 국어   문서 '],
    ['𠮷野家', ' 𠮷野 野家 '],
    ['「東京」', '「 東京 」'],
    ['Müller 2020', 'Müller 2020'],
  ])('rewrites %j as %j', (text, expected) => {
    expect(bigramCjkRuns(text)).toBe(expected);
  });
});
