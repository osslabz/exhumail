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
});
