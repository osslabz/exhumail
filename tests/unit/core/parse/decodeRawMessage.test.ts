import { describe, expect, it } from 'vitest';
import { decodeRawMessage } from '../../../../src/core/parse/decodeRawMessage.ts';
import { latin1, utf8 } from '../../../../scripts/fixtures/mboxCases';

describe('decodeRawMessage', () => {
  it('decodes valid UTF-8', () => {
    expect(decodeRawMessage(utf8('Grüße'), 100)).toEqual({
      text: 'Grüße',
      truncated: false,
    });
  });

  it('falls back to windows-1252', () => {
    expect(decodeRawMessage(latin1('Gr\xfc\xdfe \x80'), 100).text).toBe(
      'Grüße €',
    );
  });

  it('truncates at the limit without splitting a UTF-8 sequence', () => {
    expect(decodeRawMessage(utf8('aü'), 2)).toEqual({
      text: 'a',
      truncated: true,
    });
  });

  it('keeps NUL bytes', () => {
    expect(decodeRawMessage(utf8('a\0b'), 100).text).toBe('a\u0000b');
  });

  it('truncates latin1 input over the limit', () => {
    expect(decodeRawMessage(latin1('Gr\xfc\xdfe'), 3)).toEqual({
      text: 'Grü',
      truncated: true,
    });
  });

  it.each([1, 2, 3])('drops an emoji cut after %i byte(s)', (kept) => {
    expect(decodeRawMessage(utf8('a😀'), 1 + kept)).toEqual({
      text: 'a',
      truncated: true,
    });
  });

  it('keeps a whole emoji at the limit', () => {
    expect(decodeRawMessage(utf8('a😀'), 5)).toEqual({
      text: 'a😀',
      truncated: false,
    });
  });

  it('is not truncated when the size equals the limit', () => {
    expect(decodeRawMessage(utf8('ab'), 2)).toEqual({
      text: 'ab',
      truncated: false,
    });
  });

  it('decodes the bytes windows-1252 leaves undefined', () => {
    expect(decodeRawMessage(latin1('\x81\x8d'), 100).text).toBe('\u0081\u008d');
  });

  it('decodes empty input', () => {
    expect(decodeRawMessage(new Uint8Array(), 100)).toEqual({
      text: '',
      truncated: false,
    });
  });

  it('decodes an ASCII header with a UTF-8 body as UTF-8', () => {
    expect(
      decodeRawMessage(utf8('Subject: hi\r\n\r\nGrüße 😀'), 100).text,
    ).toBe('Subject: hi\r\n\r\nGrüße 😀');
  });
});
