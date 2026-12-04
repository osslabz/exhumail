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

describe('parseMessage', () => {
  it('reads the plain message headers', async () => {
    const parsed = await parseMessage(
      plainMessage({ subject: 'Quarterly report' }),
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
        )
      ).date;

    it.each(['garbage', '', null])('reads %j as undefined', async (value) => {
      expect(await dateOf(value)).toBeUndefined();
    });

    it('reads a two-digit year', async () => {
      expect(await dateOf('Mon, 14 Aug 17 11:23:45 +0200')).toBe(1502702625);
    });

    it('reads a zone-less date as UTC', async () => {
      expect(await dateOf('14 Aug 2017 11:23:45')).toBe(1502709825);
    });

    const dateFrom = async (headers: string[]) =>
      (
        await parseMessage(
          messageBytes([...headers, 'Subject: s', '', 'x'], 'lf'),
        )
      ).date;
    const received = (date: string) =>
      `Received: from a.example by b.example; ${date}`;

    it('prefers the Date header over Received', async () => {
      expect(
        await dateFrom([
          received('Tue, 5 Jan 1999 10:00:00 +0000'),
          'Date: Mon, 4 Jan 1999 10:00:00 +0100',
        ]),
      ).toBe(915440400);
    });

    it('takes the first Received date without a usable Date header', async () => {
      expect(
        await dateFrom([
          'Date: garbage',
          received('Mon, 4 Jan 1999 10:00:00 +0100'),
          received('Sun, 3 Jan 1999 10:00:00 +0000'),
        ]),
      ).toBe(915440400);
    });

    it('skips a Received header without a date', async () => {
      expect(
        await dateFrom([
          'Received: from a.example by b.example',
          received('Mon, 4 Jan 1999 10:00:00 +0100'),
        ]),
      ).toBe(915440400);
    });

    it('takes the Received date when the Date header is implausible', async () => {
      expect(
        await dateFrom([
          'Date: Mon, 1 Jan 2150 00:00:00 +0000',
          received('Mon, 4 Jan 1999 10:00:00 +0100'),
        ]),
      ).toBe(915440400);
    });

    it('takes a later Received date when the first is implausible', async () => {
      expect(
        await dateFrom([
          'Date: garbage',
          received('Mon, 1 Jan 2150 00:00:00 +0000'),
          received('Mon, 4 Jan 1999 10:00:00 +0100'),
        ]),
      ).toBe(915440400);
    });

    it('reads an obsolete zone the engine would reject', async () => {
      expect(await dateOf('Mon, 4 Jan 1999 10:00:00 MET')).toBe(915440400);
    });
  });

  it('keeps a From without an address', async () => {
    const parsed = await parseMessage(
      plainMessage({ subject: 's', from: 'not an address' }),
    );
    expect(parsed.from).toEqual({ name: 'not an address', email: '' });
  });

  it('lists attachments with their metadata', async () => {
    const parsed = await parseMessage(
      FIXTURE_MESSAGES.multipartAttachmentsCid(),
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
    const parsed = await parseMessage(FIXTURE_MESSAGES.inlineImageOnly());
    expect(parsed.attachments).toHaveLength(1);
    expect(parsed.hasAttachment).toBe(false);
  });

  it('prefers text/plain over html', async () => {
    const parsed = await parseMessage(FIXTURE_MESSAGES.multipartAlternative());
    expect(parsed.bodyText).toBe('plain text');
  });

  it('converts html-only bodies to text', async () => {
    const parsed = await parseMessage(FIXTURE_MESSAGES.htmlOnly());
    expect(parsed.bodyText).toBe('Hello & world');
  });

  it('includes an inline forwarded message', async () => {
    const parsed = await parseMessage(FIXTURE_MESSAGES.forwardedInline());
    expect(parsed.bodyText).toContain('outer body');
    expect(parsed.bodyText).toContain('inner body');
  });

  it('caps body text at BODY_TEXT_LIMIT', async () => {
    const parsed = await parseMessage(
      plainMessage({ subject: 's', body: ['a'.repeat(100_000)] }),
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
    );
    expect(parsed.bodyText).toHaveLength(BODY_TEXT_LIMIT - 1);
    expect(parsed.bodyText.endsWith('a')).toBe(true);
  });

  it('parses an empty message', async () => {
    const parsed = await parseMessage(new Uint8Array(0));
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
    const parsed = await parseMessage(FIXTURE_MESSAGES.headersOnly());
    expect(parsed.subject).toBe('s');
    expect(parsed.bodyText).toBe('');
  });

  it('keeps NUL bytes in the body', async () => {
    const parsed = await parseMessage(FIXTURE_MESSAGES.nulInBody());
    expect(parsed.bodyText).toBe('ab\u0000cd');
  });

  it('wraps postal-mime failures in MessageParseError', async () => {
    const padding = Array.from(
      { length: 2200 },
      () => `X-Pad: ${'a'.repeat(1000)}`,
    );
    const failure = await parseMessage(
      messageBytes([...padding, '', 'x'], 'lf'),
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(MessageParseError);
    expect((failure as MessageParseError).cause).toMatchObject({
      code: 'EMAXHEADERSIZE',
    });
  });
});
