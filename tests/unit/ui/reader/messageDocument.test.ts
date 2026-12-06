import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BLOCKED_IMAGE_ATTRIBUTE,
  messageDocument,
  messageFrameCsp,
  type MessageDocumentParts,
} from '../../../../src/ui/reader/messageDocument';

const THEME = join(import.meta.dirname, '../../../../src/ui/theme.css');

function lightToken(name: string): string {
  const lightRoot = /:root\s*\{([^}]*)\}/.exec(readFileSync(THEME, 'utf8'));
  const value = new RegExp(`${name}:\\s*([^;]+);`).exec(lightRoot?.[1] ?? '');
  if (value?.[1] === undefined) {
    throw new Error(`The light theme has no ${name}.`);
  }
  return value[1].trim();
}

const EMPTY_PARTS: MessageDocumentParts = {
  head: '',
  body: '',
  bodyStyle: '',
  direction: '',
};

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
        {
          head: '<style>p{}</style>',
          body: '<p>x</p>',
          bodyStyle: '',
          direction: '',
        },
        { allowRemoteImages: false },
      ),
    ).toBe(
      '<!doctype html><html><head><meta charset="utf-8">' +
        '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; font-src data:">' +
        '<meta http-equiv="x-dns-prefetch-control" content="off">' +
        '<meta name="color-scheme" content="light">' +
        '<style>:where(img[data-blocked]) { background-color: #f6f8fa; box-shadow: inset 0 0 0 1px #d1d9e0; }' +
        ' :where(img[data-blocked][alt]:not([alt=""])) { display: inline-block; contain: size; contain-intrinsic-size: auto 8em auto 1.5em; }</style>' +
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
          direction: '',
        },
        { allowRemoteImages: false },
      ),
    ).toMatch(
      /<body style="font-family: &quot;a&amp;b&quot;; color: red;"><p>x<\/p><\/body><\/html>$/,
    );
  });

  it('writes the text direction of the mail on the frame root', () => {
    expect(
      messageDocument(
        { ...EMPTY_PARTS, direction: 'rtl' },
        { allowRemoteImages: false },
      ),
    ).toMatch(/^<!doctype html><html dir="rtl"><head>/);
  });

  it('marks a blocked image with the light theme colors, since the frame is always light', () => {
    const document = messageDocument(EMPTY_PARTS, { allowRemoteImages: false });
    const style = /<style>([^<]*)<\/style>/.exec(document)?.[1];
    expect(style).toContain(`:where(img[${BLOCKED_IMAGE_ATTRIBUTE}]) {`);
    expect(style).toContain(`background-color: ${lightToken('--pane')};`);
    expect(style).toContain(`inset 0 0 0 1px ${lightToken('--border')};`);
  });

  it('marks blocked images in both modes', () => {
    expect(messageDocument(EMPTY_PARTS, { allowRemoteImages: true })).toContain(
      `<style>:where(img[${BLOCKED_IMAGE_ATTRIBUTE}]) {`,
    );
  });
});
