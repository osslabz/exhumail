import { describe, expect, it } from 'vitest';
import { htmlToText } from '../../../../src/core/parse/htmlToText.ts';

describe('htmlToText', () => {
  it('strips tags', () => {
    expect(htmlToText('<p>Hello <b>world</b></p>')).toBe('Hello world');
  });

  it('drops script, style, head and comments', () => {
    const html =
      '<html><head><title>T</title><style>p{}</style></head><body><p>Hello &amp; <b>world</b></p><script>x()</script></body></html>';
    expect(htmlToText(html)).toBe('Hello & world');
    expect(htmlToText('<!-- x -->a')).toBe('a');
    expect(htmlToText('<!--[if mso]><p>old</p><![endif]-->a')).toBe('a');
    expect(htmlToText('<STYLE>a>b{}</STYLE>a<Script>if(a<b){}</SCRIPT>b')).toBe(
      'ab',
    );
  });

  it('keeps the body of an unclosed head', () => {
    expect(htmlToText('<head><meta charset="utf-8"><body>text')).toBe('text');
  });

  it('does not mistake header for head', () => {
    expect(htmlToText('<header>x</header>')).toBe('x');
  });

  it('breaks lines at block elements', () => {
    expect(htmlToText('<p>a</p><p>b</p>')).toBe('a\nb');
    expect(htmlToText('a<br>b<BR/>c')).toBe('a\nb\nc');
    expect(htmlToText('<ul><li>x</li><li>y</li></ul>')).toBe('x\ny');
  });

  it('collapses whitespace like a browser', () => {
    expect(htmlToText('<p>a \n\t b</p>')).toBe('a b');
    expect(htmlToText('a<p></p><p></p><p></p>b')).toBe('a\nb');
    expect(htmlToText('a<br><br><br><br>b')).toBe('a\n\nb');
    expect(htmlToText('  <p> a </p>  ')).toBe('a');
  });

  it('collapses whitespace across tag boundaries', () => {
    expect(htmlToText('<b>a </b> b')).toBe('a b');
    expect(htmlToText('a <span> </span> b')).toBe('a b');
    expect(htmlToText('a<span> </span><i> </i>b')).toBe('a b');
  });

  it('does not let an unclosed quote swallow later text', () => {
    expect(
      htmlToText('<a title="oops>Hello world</a> <img alt="x"> tail'),
    ).toBe('Hello world tail');
  });

  it('separates table cells', () => {
    expect(htmlToText('<tr><td>a</td><td>b</td><th>c</th></tr>')).toBe('a b c');
  });

  it('drops CDATA sections', () => {
    expect(htmlToText('a<![CDATA[ <b>x</b> ]]>b')).toBe('ab');
  });

  it('treats <!--> as an empty comment', () => {
    expect(htmlToText('a<!-->b')).toBe('ab');
    expect(htmlToText('a<!--->b')).toBe('ab');
  });

  it('ignores > inside quoted attributes', () => {
    expect(htmlToText('<a title="a>b">x</a>')).toBe('x');
    expect(htmlToText("<a title='a>b'>x</a>")).toBe('x');
  });

  it('treats a quote as an attribute value only after =', () => {
    expect(htmlToText("<a b=don't>x</a> y")).toBe('x y');
    expect(htmlToText('<a it\'s title = "a>b">x</a>')).toBe('x');
  });

  it('does not drop text after an unclosed quote in a tag', () => {
    expect(htmlToText('<a title="oops>x</a> rest')).toBe('x rest');
    expect(htmlToText("<a title='oops>x</a> rest")).toBe('x rest');
  });

  it('keeps an unterminated tag as text', () => {
    expect(htmlToText('a <b c')).toBe('a <b c');
    expect(htmlToText('<p>a</p> <b c')).toBe('a\n<b c');
  });

  it('drops everything after an unterminated comment, script or style', () => {
    expect(htmlToText('a<!-- b')).toBe('a');
    expect(htmlToText('a<script>b')).toBe('a');
    expect(htmlToText('a<style>b')).toBe('a');
  });

  it('keeps a stray < as text', () => {
    expect(htmlToText('1 < 2 and 3 <4')).toBe('1 < 2 and 3 <4');
  });

  it('decodes named and numeric entities', () => {
    expect(htmlToText('&amp;&lt;&gt;&quot;&apos;')).toBe('&<>"\'');
    expect(htmlToText('a&nbsp;b')).toBe('a b');
    expect(htmlToText('&eacute;&uuml;&szlig;&euro;')).toBe('éüß€');
    expect(htmlToText('&iexcl;&yuml;&hellip;&mdash;')).toBe('¡ÿ…—');
    expect(htmlToText('&#8364;&#x41;')).toBe('€A');
  });

  it('keeps unknown or unterminated entities', () => {
    expect(htmlToText('&foo; &amp')).toBe('&foo; &amp');
    expect(htmlToText('&#; &#x; &#12')).toBe('&#; &#x; &#12');
  });

  it('replaces out-of-range code points', () => {
    expect(htmlToText('&#x110000;')).toBe('�');
    expect(htmlToText('&#0;&#xD800;')).toBe('��');
  });

  it('skips a huge inline base64 attribute', () => {
    const src = 'A'.repeat(5_000_000);
    expect(htmlToText(`x<img src="data:image/png;base64,${src}">y`)).toBe('xy');
  });

  // Linear work grows 4x when the input does and quadratic work 16x, so a ratio under 8 separates them without a wall-clock budget.
  const bestOf = (runs: number, html: string) => {
    let best = Infinity;
    for (let run = 0; run < runs; run++) {
      const started = performance.now();
      htmlToText(html);
      best = Math.min(best, performance.now() - started);
    }
    return best;
  };
  const MIN_MEASURABLE_MS = 1;

  it.each([
    ['<<<<', (n: number) => '<'.repeat(n), 1_000_000],
    [
      'an unterminated comment',
      (n: number) => '<!--' + 'a'.repeat(n),
      40_000_000,
    ],
    ['unterminated tags', (n: number) => '<a '.repeat(n), 300_000],
    ['unterminated quotes', (n: number) => '<a "'.repeat(n), 300_000],
    [
      'unclosed quoted values',
      (n: number) => '<a b="'.repeat(n) + '>',
      12_000_000,
    ],
    [
      'quoted greater-than signs',
      (n: number) => "<a x='>' ".repeat(n),
      100_000,
    ],
    ['unterminated scripts', (n: number) => '<script>'.repeat(n), 120_000],
    ['unterminated heads', (n: number) => '<head>'.repeat(n), 150_000],
    ['ampersands', (n: number) => '&#'.repeat(n), 500_000],
  ])('runs in linear time on %s', (_name, build, size) => {
    htmlToText(build(size / 4));
    const small = bestOf(3, build(size / 4));
    const large = bestOf(3, build(size));
    expect(large / Math.max(small, MIN_MEASURABLE_MS)).toBeLessThan(8);
  });
});
