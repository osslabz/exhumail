import { describe, expect, it } from 'vitest';
import {
  findTextLinks,
  PLAIN_TEXT_LINK_LIMIT,
} from '../../../../src/ui/reader/plainTextLinks.ts';

const linked = (text: string) =>
  findTextLinks(text).map(({ start, end, href }) => [
    text.slice(start, end),
    href,
  ]);

const BODY = [
  'See https://example.com/page, or the wiki (https://example.com/wiki/Foo_(bar)).',
  'Write to alice@example.com.',
  'Old site: www.example.org.',
  'Not links: javascript:alert(1) ftp://example.com/file',
].join('\n');

describe('findTextLinks', () => {
  it('links web addresses, www hosts and e-mail addresses', () => {
    expect(linked(BODY)).toEqual([
      ['https://example.com/page', 'https://example.com/page'],
      [
        'https://example.com/wiki/Foo_(bar)',
        'https://example.com/wiki/Foo_(bar)',
      ],
      ['alice@example.com', 'mailto:alice@example.com'],
      ['www.example.org', 'http://www.example.org/'],
    ]);
  });

  it('keeps trailing punctuation and wrapping brackets out of a link', () => {
    expect(linked('<https://example.com/a>')).toEqual([
      ['https://example.com/a', 'https://example.com/a'],
    ]);
    expect(linked('"https://example.com/q"')).toEqual([
      ['https://example.com/q', 'https://example.com/q'],
    ]);
    expect(linked('Go to https://example.com/a?b=c&d=e#f.')).toEqual([
      ['https://example.com/a?b=c&d=e#f', 'https://example.com/a?b=c&d=e#f'],
    ]);
    expect(linked('(see https://example.com/x)')).toEqual([
      ['https://example.com/x', 'https://example.com/x'],
    ]);
  });

  it('keeps closing brackets, quotes and marks out of a link', () => {
    for (const wrapped of [
      '[https://example.com/a]',
      '{https://example.com/a}',
      '\u201chttps://example.com/a\u201d',
      '\u2018https://example.com/a\u2019',
      '\u00abhttps://example.com/a\u00bb',
      '\u300chttps://example.com/a\u300d',
      'https://example.com/a\u2026',
      '*https://example.com/a*',
    ]) {
      expect(linked(wrapped)).toEqual([
        ['https://example.com/a', 'https://example.com/a'],
      ]);
    }
  });

  it('keeps balanced square and curly brackets in a link', () => {
    expect(linked('[https://example.com/a[1]]')).toEqual([
      ['https://example.com/a[1]', 'https://example.com/a[1]'],
    ]);
    expect(linked('https://example.com/{id}')).toEqual([
      ['https://example.com/{id}', 'https://example.com/%7Bid%7D'],
    ]);
  });

  it('writes the parsed href and keeps the text as written', () => {
    expect(linked('https://bücher.example/straße')).toEqual([
      [
        'https://bücher.example/straße',
        'https://xn--bcher-kva.example/stra%C3%9Fe',
      ],
    ]);
  });

  it('leaves other schemes and broken addresses as text', () => {
    expect(
      linked(
        'javascript:alert(1) ftp://example.com/ file:///etc/hosts data:text/html,x https:// user@localhost',
      ),
    ).toEqual([]);
  });

  it('links an address on a www host as an address', () => {
    expect(linked('webmaster@www.example.com')).toEqual([
      ['webmaster@www.example.com', 'mailto:webmaster@www.example.com'],
    ]);
  });

  it(`links the first ${PLAIN_TEXT_LINK_LIMIT} links and leaves the rest as text`, () => {
    const text = Array.from(
      { length: PLAIN_TEXT_LINK_LIMIT + 1 },
      (_, index) => `user${index}@example.com`,
    ).join(' ');
    const links = findTextLinks(text);
    expect(links).toHaveLength(PLAIN_TEXT_LINK_LIMIT);
    expect(links.at(-1)?.href).toBe(
      `mailto:user${PLAIN_TEXT_LINK_LIMIT - 1}@example.com`,
    );
  });

  it('does not link an address inside a web address', () => {
    expect(linked('https://example.com/?to=bob@example.com')).toEqual([
      [
        'https://example.com/?to=bob@example.com',
        'https://example.com/?to=bob@example.com',
      ],
    ]);
  });
});
