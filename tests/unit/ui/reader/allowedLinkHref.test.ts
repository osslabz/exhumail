import { describe, expect, it } from 'vitest';
import { allowedLinkHref } from '../../../../src/ui/reader/allowedLinkHref';

describe('allowedLinkHref', () => {
  it.each([
    ['https://example.com/page', 'https://example.com/page'],
    ['http://example.com', 'http://example.com/'],
    ['HTTPS://Example.COM/a', 'https://example.com/a'],
    ['  https://example.com/a  ', 'https://example.com/a'],
    ['ht\ttps://example.com/a', 'https://example.com/a'],
    ['https:example.com/a', 'https://example.com/a'],
    ['https:\\\\example.com\\a', 'https://example.com/a'],
    [
      'mailto:alice@example.com?subject=Hi',
      'mailto:alice@example.com?subject=Hi',
    ],
    ['MAILTO:alice@example.com', 'mailto:alice@example.com'],
    ['tel:+4930123456', 'tel:+4930123456'],
    ['\u0000https://a.example/', 'https://a.example/'],
  ])('keeps %j as %s', (input, href) => {
    expect(allowedLinkHref(input)).toBe(href);
  });

  it.each([
    'other.html',
    '/exhumail/',
    '?archive=mail',
    '#top',
    '//example.com/a',
    '\\\\example.com\\a',
    '',
    'https://',
    'javascript:alert(1)',
    'java\tscript:alert(1)',
    'data:text/html,hi',
    'file:///etc/hosts',
    'ftp://example.com/',
    'cid:part@example.com',
  ])('drops %j', (input) => {
    expect(allowedLinkHref(input)).toBeUndefined();
  });
});
