import { describe, expect, it } from 'vitest';
import { textSegments } from '../../../../src/ui/reader/textSegments';

describe('textSegments', () => {
  it('splits text into marked and plain segments', () => {
    expect(textSegments('a bc d', [{ start: 2, end: 4 }])).toEqual([
      { text: 'a ', marked: false },
      { text: 'bc', marked: true },
      { text: ' d', marked: false },
    ]);
  });

  it('returns one plain segment without ranges', () => {
    expect(textSegments('a bc d', [])).toEqual([
      { text: 'a bc d', marked: false },
    ]);
  });

  it('has no empty segments at the edges', () => {
    expect(textSegments('ab', [{ start: 0, end: 2 }])).toEqual([
      { text: 'ab', marked: true },
    ]);
  });
});
