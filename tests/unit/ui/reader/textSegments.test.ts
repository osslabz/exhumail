import { describe, expect, it } from 'vitest';
import {
  highlightSegments,
  textRuns,
  textSegments,
} from '../../../../src/ui/reader/textSegments.ts';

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

describe('textRuns', () => {
  it('splits text into link runs and marks', () => {
    expect(
      textRuns(
        'go https://a.example/x now',
        [{ start: 3, end: 22, href: 'https://a.example/x' }],
        [{ start: 0, end: 8 }],
      ),
    ).toEqual([
      { href: undefined, segments: [{ text: 'go ', marked: true }] },
      {
        href: 'https://a.example/x',
        segments: [
          { text: 'https', marked: true },
          { text: '://a.example/x', marked: false },
        ],
      },
      { href: undefined, segments: [{ text: ' now', marked: false }] },
    ]);
  });

  it('returns one run without links', () => {
    expect(textRuns('a bc d', [], [{ start: 2, end: 4 }])).toEqual([
      {
        href: undefined,
        segments: [
          { text: 'a ', marked: false },
          { text: 'bc', marked: true },
          { text: ' d', marked: false },
        ],
      },
    ]);
  });
});

describe('highlightSegments', () => {
  it('marks the terms as the reader does', () => {
    expect(highlightSegments('Die Stromrechnung', ['strom'])).toEqual([
      { text: 'Die ', marked: false },
      { text: 'Strom', marked: true },
      { text: 'rechnung', marked: false },
    ]);
  });

  it('marks nothing without terms', () => {
    expect(highlightSegments('Die Stromrechnung', [])).toEqual([
      { text: 'Die Stromrechnung', marked: false },
    ]);
  });
});
