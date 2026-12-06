// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  neutralizeStyleSheet,
  referencesFetch,
} from '../../../../src/ui/reader/neutralizeCss';

const R = 'https://remote.exhumail.test';

describe('referencesFetch', () => {
  it.each([
    ['background-image', `var(--n, u\\72l(${R}/a.png))`],
    ['background-image', `var(--n, \\75 rl(${R}/a.png))`],
    ['background-image', `var(--n, im\\61ge-set('${R}/a.png' 1x))`],
    ['content', `v\\61r(--n, 'url("data:' url(${R}/a.png) '")')`],
    ['content', `V\\41R(--n, 'url("data:' url(${R}/a.png) '")')`],
    ['background-image', `if(else: u\\72l(${R}/a.png))`],
    ['background-image', `inherit(--n, url(${R}/a.png))`],
    ['content', `--f('url("data:' url(${R}/a.png) '")')`],
    ['content', `\\--f(u\\72l(${R}/a.png))`],
  ])('drops %s: %s, which the engine keeps as written', (property, value) => {
    expect(referencesFetch(property, value)).toBe(true);
  });

  it.each([
    ['content', `"url("data: url(${R}/a.png) ")"`],
    ['content', `'url("data:' url(${R}/a.png) '")'`],
    ['background-image', `url("data:,a\n url(${R}/a.png) ")`],
    ['background-image', `url("data:,a"), url(${R}/a.png)`],
    ['background-image', 'url("x.png")'],
  ])('drops %s: %s, whose strings hide a url token', (property, value) => {
    expect(referencesFetch(property, value)).toBe(true);
  });

  it.each([
    ['content', '"\\""'],
    ['background-image', `url("data:,a\\") url(${R}/a.png)")`],
  ])('drops %s: %s, which holds an escape', (property, value) => {
    expect(referencesFetch(property, value)).toBe(true);
  });

  it.each([
    ['background-image', 'url("data:image/png;base64,AAAA")'],
    ['src', 'url("data:font/woff2;base64,AAAA") format("woff2")'],
    [
      'background-image',
      `url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg'%3e%3c/svg%3e")`,
    ],
    ['content', '"it\'s"'],
    ['color', 'var(--accent)'],
    ['font-family', '"Bob\'s Font", serif'],
  ])('keeps %s: %s', (property, value) => {
    expect(referencesFetch(property, value)).toBe(false);
  });
});

describe('neutralizeStyleSheet', () => {
  it('drops @import without a trace', () => {
    expect(
      neutralizeStyleSheet(`@import url("${R}/a.css"); p { color: red; }`)?.css,
    ).toBe('p { color: red; }');
  });

  it("keeps the mail's own namespace rules", () => {
    const css =
      neutralizeStyleSheet(
        '@namespace svg url(http://www.w3.org/2000/svg); svg|a { color: red; }',
      )?.css ?? '';
    expect(css).toContain('@namespace svg url("http://www.w3.org/2000/svg");');
    expect(css).toContain('svg|a');
    expect(css).not.toContain('exhumail-import-guard');
  });

  it('drops a namespace after a layer statement with the rules that use it', () => {
    expect(
      neutralizeStyleSheet(
        '@layer a; @namespace svg url(http://www.w3.org/2000/svg); svg|a { color: red; } p { color: blue; }',
      )?.css,
    ).toBe('@layer a;\np { color: blue; }');
  });
});
