import { describe, expect, it } from 'vitest';
import {
  messageDocument,
  messageFrameCsp,
} from '../../../../src/ui/reader/messageDocument';

describe('messageFrameCsp', () => {
  it('builds the blocking frame policy', () => {
    expect(messageFrameCsp(false)).toBe(
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:",
    );
  });

  it('adds remote images after the opt-in', () => {
    expect(messageFrameCsp(true)).toBe(
      "default-src 'none'; img-src data: http: https:; style-src 'unsafe-inline'; font-src data:",
    );
  });
});

describe('messageDocument', () => {
  it('puts the policy first and turns DNS prefetch off', () => {
    expect(
      messageDocument(
        { head: '<style>p{}</style>', body: '<p>x</p>', bodyStyle: '' },
        { allowRemoteImages: false },
      ),
    ).toBe(
      '<!doctype html><html><head><meta charset="utf-8">' +
        '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; font-src data:">' +
        '<meta http-equiv="x-dns-prefetch-control" content="off">' +
        '<meta name="color-scheme" content="light">' +
        '<style>p{}</style></head><body><p>x</p></body></html>',
    );
  });

  it('writes the body presentation on the frame body', () => {
    expect(
      messageDocument(
        {
          head: '',
          body: '<p>x</p>',
          bodyStyle: 'font-family: "a&b"; color: red;',
        },
        { allowRemoteImages: false },
      ),
    ).toMatch(
      /<body style="font-family: &quot;a&amp;b&quot;; color: red;"><p>x<\/p><\/body><\/html>$/,
    );
  });
});
