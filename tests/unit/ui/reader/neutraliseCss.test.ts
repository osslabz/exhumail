import { describe, expect, it } from 'vitest';
import { referencesFetch } from '../../../../src/ui/reader/neutraliseCss';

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
