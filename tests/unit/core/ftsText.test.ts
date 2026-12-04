import { describe, expect, it } from 'vitest';
import { textSearchOf } from '../../../src/core/ftsText';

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
