import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  contentHash,
  normalisedHashInput,
  type HashFunction,
} from '../../../../src/core/parse/contentHash.ts';
import {
  FIXTURE_MESSAGES,
  plainMessage,
} from '../../../../scripts/fixtures/mboxCases';

const sha256: HashFunction = (data) => crypto.subtle.digest('SHA-256', data);
const utf8 = (text: string) => new TextEncoder().encode(text);
const normalisedText = (text: string) =>
  new TextDecoder().decode(normalisedHashInput(utf8(text)));
const BOOKKEEPING_HEADERS = [
  'X-Mozilla-Status: 0009',
  'X-Mozilla-Status2: 00000000',
  `X-Mozilla-Keys:${' '.repeat(16)}`,
  'Status: RO',
  'X-Status: A',
  'X-Keywords: $label1,',
  '\tjunk',
  'x-uid: 42',
  'X-UIDL: 4711.abc',
  'X-Account-Key: account3',
];

describe('contentHash', () => {
  it('hashes the normalised bytes', async () => {
    expect(
      await contentHash(utf8('Subject: a\r\n\r\nb \r\n\r\n'), sha256),
    ).toBe(createHash('sha256').update('Subject: a\n\nb').digest('hex'));
  });

  it('ignores CRLF versus LF', async () => {
    expect(
      await contentHash(plainMessage({ subject: 's', eol: 'crlf' }), sha256),
    ).toBe(
      await contentHash(plainMessage({ subject: 's', eol: 'lf' }), sha256),
    );
  });

  it('ignores bookkeeping headers', async () => {
    const withBookkeeping = plainMessage({
      subject: 's',
      extraHeaders: BOOKKEEPING_HEADERS,
    });
    expect(await contentHash(withBookkeeping, sha256)).toBe(
      await contentHash(plainMessage({ subject: 's' }), sha256),
    );
  });

  it('ignores differing mozilla status values', async () => {
    const withStatus = (status: string) =>
      plainMessage({
        subject: 'duplicate a',
        eol: 'lf',
        extraHeaders: [`X-Mozilla-Status: ${status}`],
      });
    expect(await contentHash(withStatus('0001'), sha256)).toBe(
      await contentHash(withStatus('0009'), sha256),
    );
  });

  it('ignores trailing whitespace', async () => {
    const withBody = (body: string[]) =>
      plainMessage({ subject: 's', eol: 'lf', body });
    expect(await contentHash(withBody(['b  ', '', '']), sha256)).toBe(
      await contentHash(withBody(['b']), sha256),
    );
  });

  it('keeps bookkeeping header names that appear in the body', async () => {
    const plain = plainMessage({ subject: 's' });
    const quoted = plainMessage({
      subject: 's',
      body: ['Hello Bob,', 'see attached.', 'X-Mozilla-Status: 0009'],
    });
    expect(await contentHash(quoted, sha256)).not.toBe(
      await contentHash(plain, sha256),
    );
    expect(new TextDecoder().decode(normalisedHashInput(quoted))).toContain(
      'X-Mozilla-Status: 0009',
    );
  });

  it('drops bookkeeping headers of the top block only', () => {
    expect(
      normalisedText(
        'Subject: s\nStatus: RO\n\nbody\nStatus: RO\nX-Mozilla-Status: 0009\n',
      ),
    ).toBe('Subject: s\n\nbody\nStatus: RO\nX-Mozilla-Status: 0009');
  });

  it('hashes a POP copy with X-UIDL like an IMAP copy without it', async () => {
    const hashOf = (extraHeaders: string[]) =>
      contentHash(plainMessage({ subject: 's', extraHeaders }), sha256);
    expect(await hashOf(['X-UIDL: 4711.abc'])).toBe(await hashOf([]));
  });

  it('keeps other headers and the body', async () => {
    const hashOf = (
      subject: string,
      extraHeaders?: string[],
      body?: string[],
    ) => contentHash(plainMessage({ subject, extraHeaders, body }), sha256);
    const plain = await hashOf('s');
    expect(await hashOf('other')).not.toBe(plain);
    expect(await hashOf('s', [], ['different'])).not.toBe(plain);
    expect(await hashOf('s', ['X-UID-Other: 42'])).not.toBe(plain);
  });

  it('keeps raw 8-bit header bytes', () => {
    const normalised = normalisedHashInput(FIXTURE_MESSAGES.raw8bitLatin1());
    expect(normalised).toContain(0xfc);
    expect(normalised).toContain(0x80);
  });

  it('normalises a message without a header terminator', () => {
    expect(normalisedText('Subject: s\r\nStatus: RO\r\nTo: a ')).toBe(
      'Subject: s\nTo: a',
    );
  });

  it('hands the hash function exactly the normalised bytes', async () => {
    const input = plainMessage({
      subject: 's',
      extraHeaders: BOOKKEEPING_HEADERS,
    });
    const received: Uint8Array[] = [];
    await contentHash(input, (data) => {
      received.push(data);
      return Promise.resolve(new ArrayBuffer(2));
    });
    expect(received).toEqual([normalisedHashInput(input)]);
  });

  it('formats the digest as lowercase hex', async () => {
    const digest = new Uint8Array([0, 171, 255]);
    expect(
      await contentHash(new Uint8Array(), () => Promise.resolve(digest.buffer)),
    ).toBe('00abff');
  });
});
