import { describe, expect, it } from 'vitest';
import { MessageParseError } from '../../../../src/core/errors.ts';
import {
  BODY_TEXT_LIMIT,
  parseMessage,
} from '../../../../src/core/parse/parseMessage.ts';
import {
  FIXTURE_MESSAGES,
  messageBytes,
  plainMessage,
} from '../../../../scripts/fixtures/mboxCases';

const options = { unescapeFrom: false };

describe('parseMessage', () => {
  it('reads the plain message headers', async () => {
    const parsed = await parseMessage(
      plainMessage({ subject: 'Quarterly report' }),
      options,
    );
    expect(parsed).toEqual({
      subject: 'Quarterly report',
      messageId: '<quarterly-report@example.org>',
      date: 1502702625,
      from: { name: 'Alice Example', email: 'alice@example.org' },
      addresses: [
        { role: 'from', name: 'Alice Example', email: 'alice@example.org' },
        { role: 'to', name: 'Bob', email: 'bob@example.org' },
        { role: 'to', name: '', email: 'carol@example.org' },
        { role: 'cc', name: '', email: 'dave@example.org' },
        { role: 'cc', name: 'Eve', email: 'eve@example.org' },
      ],
      bodyText: 'Hello Bob,\nsee attached.',
      attachments: [],
      hasAttachment: false,
    });
  });

  it('leaves messageId undefined without a Message-ID', async () => {
    const parsed = await parseMessage(
      plainMessage({ subject: 's', messageId: null }),
      options,
    );
    expect(parsed.messageId).toBeUndefined();
  });

  describe('date handling', () => {
    const dateOf = async (value: string | null) =>
      (
        await parseMessage(
          messageBytes(
            [
              ...(value === null ? [] : [`Date: ${value}`]),
              'Subject: s',
              '',
              'x',
            ],
            'lf',
          ),
          options,
        )
      ).date;

    it.each(['garbage', '', null])('reads %j as undefined', async (value) => {
      expect(await dateOf(value)).toBeUndefined();
    });

    it('reads a two-digit year', async () => {
      expect(await dateOf('Mon, 14 Aug 17 11:23:45 +0200')).toBe(1502702625);
    });

    it('reads a zone-less date in local time', async () => {
      const seconds = await dateOf('14 Aug 2017 11:23:45');
      expect(Math.abs((seconds ?? 0) - 1502709825)).toBeLessThanOrEqual(
        14 * 3600,
      );
    });
  });

  it('keeps a From without an address', async () => {
    const parsed = await parseMessage(
      plainMessage({ subject: 's', from: 'not an address' }),
      options,
    );
    expect(parsed.from).toEqual({ name: 'not an address', email: '' });
  });

  it('lists attachments with their metadata', async () => {
    const parsed = await parseMessage(
      FIXTURE_MESSAGES.multipartAttachmentsCid(),
      options,
    );
    expect(parsed.attachments).toEqual([
      {
        filename: null,
        mimeType: 'image/png',
        size: 8,
        contentId: '<img1@example.org>',
        related: true,
      },
      {
        filename: 'Résumé.pdf',
        mimeType: 'application/pdf',
        size: 9,
        related: false,
      },
    ]);
    expect(parsed.hasAttachment).toBe(true);
    expect(parsed.bodyText).toBe('Hi');
  });

  it('does not count an inline cid image as attachment', async () => {
    const parsed = await parseMessage(
      FIXTURE_MESSAGES.inlineImageOnly(),
      options,
    );
    expect(parsed.attachments).toHaveLength(1);
    expect(parsed.hasAttachment).toBe(false);
  });

  it('prefers text/plain over html', async () => {
    const parsed = await parseMessage(
      FIXTURE_MESSAGES.multipartAlternative(),
      options,
    );
    expect(parsed.bodyText).toBe('plain text');
  });

  it('converts html-only bodies to text', async () => {
    const parsed = await parseMessage(FIXTURE_MESSAGES.htmlOnly(), options);
    expect(parsed.bodyText).toBe('Hello & world');
  });

  it('includes an inline forwarded message', async () => {
    const parsed = await parseMessage(
      FIXTURE_MESSAGES.forwardedInline(),
      options,
    );
    expect(parsed.bodyText).toContain('outer body');
    expect(parsed.bodyText).toContain('inner body');
  });

  it('caps body text at BODY_TEXT_LIMIT', async () => {
    const parsed = await parseMessage(
      plainMessage({ subject: 's', body: ['a'.repeat(100_000)] }),
      options,
    );
    expect(parsed.bodyText).toHaveLength(BODY_TEXT_LIMIT);
    expect(BODY_TEXT_LIMIT).toBe(65_536);
  });

  it('does not split a surrogate pair at the cap', async () => {
    const parsed = await parseMessage(
      plainMessage({
        subject: 's',
        body: [`${'a'.repeat(BODY_TEXT_LIMIT - 1)}😀b`],
      }),
      options,
    );
    expect(parsed.bodyText).toHaveLength(BODY_TEXT_LIMIT - 1);
    expect(parsed.bodyText.endsWith('a')).toBe(true);
  });

  it('unescapes >From only when asked', async () => {
    const bytes = FIXTURE_MESSAGES.escapedFrom();
    const unescaped = await parseMessage(bytes, { unescapeFrom: true });
    expect(unescaped.bodyText.split('\n')).toEqual([
      'From here',
      '>From there',
      '> From quoted',
      '>Fromage',
    ]);
    const kept = await parseMessage(bytes, { unescapeFrom: false });
    expect(kept.bodyText.split('\n')[0]).toBe('>From here');
  });

  it('parses an empty message', async () => {
    const parsed = await parseMessage(new Uint8Array(0), options);
    expect(parsed).toEqual({
      subject: '',
      addresses: [],
      bodyText: '',
      attachments: [],
      hasAttachment: false,
    });
    expect('messageId' in parsed).toBe(false);
    expect('date' in parsed).toBe(false);
    expect('from' in parsed).toBe(false);
  });

  it('parses a headers-only message without a blank line', async () => {
    const parsed = await parseMessage(FIXTURE_MESSAGES.headersOnly(), options);
    expect(parsed.subject).toBe('s');
    expect(parsed.bodyText).toBe('');
  });

  it('keeps NUL bytes in the body', async () => {
    const parsed = await parseMessage(FIXTURE_MESSAGES.nulInBody(), options);
    expect(parsed.bodyText).toBe('ab\u0000cd');
  });

  it('wraps postal-mime failures in MessageParseError', async () => {
    const padding = Array.from(
      { length: 2200 },
      () => `X-Pad: ${'a'.repeat(1000)}`,
    );
    const failure = await parseMessage(
      messageBytes([...padding, '', 'x'], 'lf'),
      options,
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(MessageParseError);
    expect((failure as MessageParseError).cause).toMatchObject({
      code: 'EMAXHEADERSIZE',
    });
  });
});
