import { describe, expect, it } from 'vitest';
import { neutraliseCss } from '../../../../src/ui/reader/neutraliseCss';

const DATA = 'data:image/png;base64,AAAA';

describe('neutraliseCss', () => {
  it('returns CSS without URLs unchanged', () => {
    const css = '.a\\:b { color: red; margin: 0 }';
    expect(neutraliseCss(css)).toBe(css);
  });

  it('keeps data URLs', () => {
    const css = `p { background: url(${DATA}) }`;
    expect(neutraliseCss(css)).toBe(css);
    expect(neutraliseCss(`p { background: URL( "${DATA}" ) }`)).toContain(DATA);
  });

  it.each([
    ['unquoted', 'url(https://r.test/a.png)'],
    ['double quoted', 'url("https://r.test/a.png")'],
    ['single quoted', "url('//r.test/a.png')"],
    ['relative', 'url(a.png)'],
    ['spaced', 'url(  https://r.test/a.png  )'],
    ['upper case', 'URL(https://r.test/a.png)'],
    ['escaped function name', 'u\\72l(https://r.test/a.png)'],
    ['escaped scheme', 'url(\\68ttps://r.test/a.png)'],
    [
      'commented',
      'url(https://r.test/a.png/**/) url(/* x */https://r.test/b.png)',
    ],
  ])('replaces a %s URL', (_name, value) => {
    const out = neutraliseCss(`p { background: ${value}; color: red }`);
    expect(out).not.toContain('r.test');
    expect(out).toContain('url("data:,")');
    expect(out).toContain('color: red');
  });

  it('removes @import in every form', () => {
    const css =
      '@import "https://r.test/a.css"; @IMPORT url(https://r.test/b.css) screen;' +
      " @im\\70ort 'x;y.css'; p { color: red }";
    const out = neutraliseCss(css);
    expect(out).not.toMatch(/import/i);
    expect(out).not.toContain('r.test');
    expect(out).toContain('p { color: red }');
  });

  it('blocks functions that take a bare URL string', () => {
    const out = neutraliseCss(
      'p { background: image-set("https://r.test/a.png" 1x); b: -webkit-image-set("https://r.test/b.png" 1x); c: src("https://r.test/c.png") }',
    );
    expect(out).not.toMatch(/image-set\(|src\(/i);
  });

  it('survives an unterminated url', () => {
    expect(
      neutraliseCss('p { background: url(https://r.test/a.png'),
    ).not.toContain('r.test');
  });
});
