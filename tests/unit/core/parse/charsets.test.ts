import { describe, expect, it } from 'vitest';
import { parseMessage } from '../../../../src/core/parse/parseMessage.ts';
import {
  BOGUS_CHARSETS,
  FIXTURE_MESSAGES,
  bogusCharsetMessage,
} from '../../../../scripts/fixtures/mboxCases';

const options = { unescapeFrom: true };

describe('encoded-word headers', () => {
  it.each([
    ['rfc2047Latin1Q', 'Grüße'],
    ['rfc2047Utf8', 'Grüße'],
    ['rfc2047Windows1251', 'Привет'],
    ['rfc2047Koi8r', 'Привет'],
    ['rfc2047Adjacent', 'ab'],
  ] as const)(
    'decodes the encoded-word subject of %s',
    async (name, subject) => {
      const parsed = await parseMessage(FIXTURE_MESSAGES[name](), options);
      expect(parsed.subject).toBe(subject);
    },
  );

  it('decodes an encoded-word sender name', async () => {
    const parsed = await parseMessage(FIXTURE_MESSAGES.rfc2047Utf8(), options);
    expect(parsed.from?.name).toBe('Jürgen');
  });

  it('decodes an RFC 2231 attachment filename', async () => {
    const parsed = await parseMessage(
      FIXTURE_MESSAGES.rfc2047Filename(),
      options,
    );
    expect(parsed.attachments[0]?.filename).toBe('Résumé.pdf');
  });
});

describe('raw 8-bit headers', () => {
  it('decodes raw latin-1 header bytes as windows-1252', async () => {
    const parsed = await parseMessage(
      FIXTURE_MESSAGES.raw8bitLatin1(),
      options,
    );
    expect(parsed.subject).toBe('Grüße € “Zitat”');
    expect(parsed.from?.name).toBe('Jürgen Müller');
  });

  it('keeps raw UTF-8 headers as UTF-8', async () => {
    const parsed = await parseMessage(FIXTURE_MESSAGES.raw8bitUtf8(), options);
    expect(parsed.subject).toBe('Grüße 🤓');
  });

  it('decides the header charset per header', async () => {
    const parsed = await parseMessage(FIXTURE_MESSAGES.raw8bitMixed(), options);
    expect(parsed.subject).toBe('Grüße');
    expect(parsed.from?.name).toBe('Jürgen');
  });

  it('reads raw koi8-r header bytes as windows-1252 (known limitation)', async () => {
    const parsed = await parseMessage(FIXTURE_MESSAGES.raw8bitKoi8r(), options);
    expect(parsed.subject).toBe('ðÒÉ×ÅÔ');
    expect(parsed.bodyText).toBe('Привет');
  });
});

describe('body charsets', () => {
  it.each([
    ['bodyUtf8Qp', 'Grüße'],
    ['bodyIso88591', 'Grüße'],
    ['bodyIso885915', '€ 5'],
    ['bodyWindows1252', '€ 5 “q”'],
    ['bodyWindows1251', 'Привет'],
    ['bodyKoi8r', 'Привет'],
    ['bodyUtf7', 'Hi +AOQ-'],
  ] as const)('decodes the %s body', async (name, text) => {
    const parsed = await parseMessage(FIXTURE_MESSAGES[name](), options);
    expect(parsed.bodyText).toBe(text);
  });

  it.each(BOGUS_CHARSETS)(
    'reads a body labelled %s without throwing',
    async (label) => {
      const parsed = await parseMessage(bogusCharsetMessage(label), options);
      expect(parsed.bodyText).toBe('hello ü');
    },
  );

  it.each(['bodyCteText', 'bodyCteUtf8'] as const)(
    'tolerates the invalid transfer encoding of %s',
    async (name) => {
      const parsed = await parseMessage(FIXTURE_MESSAGES[name](), options);
      expect(parsed.bodyText).toBe('hello ü');
    },
  );
});
