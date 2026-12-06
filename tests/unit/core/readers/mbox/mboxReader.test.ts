import { describe, expect, it } from 'vitest';
import { elementAt } from '../../../../../src/core/indexedAccess';
import { mboxReader } from '../../../../../src/core/readers/mbox/mboxReader';
import { isMboxSeparatorBytes } from '../../../../../src/core/readers/mbox/separator';
import { UNKNOWN_FLAGS } from '../../../../../src/core/readers/mbox/mozillaStatus';
import {
  DEFAULT_CHUNK_SIZE,
  type MessageFlags,
} from '../../../../../src/core/readers/types';
import {
  FIXTURE_MESSAGES,
  MBOX_CASES,
  largeMessageMbox,
  latin1,
  plainMessage,
  rawMboxFile,
  SEPARATORS,
  utf8,
} from '../../../../../scripts/fixtures/mboxCases';
import { collect } from '../../../helpers/collect';
import { defined } from '../../../../shared/defined';
import { readAll, toBlob } from '../../../helpers/readAll';

const text = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');

function fixture(name: string): Uint8Array {
  const bytes = MBOX_CASES.get(name);
  if (bytes === undefined) throw new Error(`no fixture ${name}`);
  return bytes;
}

const catalog = [...MBOX_CASES].filter(([name]) => !name.endsWith('.msf'));

const known = (set: Partial<MessageFlags> = {}): MessageFlags => ({
  ...UNKNOWN_FLAGS,
  known: true,
  ...set,
});

function lineEndingAt(source: Uint8Array, offset: number): Uint8Array {
  let start = offset - 1;
  while (start > 0 && source[start - 1] !== 0x0a) start -= 1;
  return source.subarray(start, offset);
}

describe.each([1, 3, 7, 4096, DEFAULT_CHUNK_SIZE])(
  'mboxReader with chunkSize %i',
  (chunkSize) => {
    it('maps every message back to its source bytes', async () => {
      for (const [name, source] of catalog) {
        const { messages, anomalies } = await readAll(source, { chunkSize });
        expect(anomalies, name).toEqual([]);
        let previousEnd = 0;
        for (const { offset, length, bytes } of messages) {
          expect(offset, name).toBeGreaterThanOrEqual(previousEnd);
          expect(bytes, name).toEqual(source.subarray(offset, offset + length));
          expect(isMboxSeparatorBytes(lineEndingAt(source, offset)), name).toBe(
            true,
          );
          previousEnd = offset + length;
        }
      }
    });

    it.each([
      ['separator-dash-date', 3],
      ['separator-bare-crlf', 3],
      ['separator-token', 3],
      ['separator-mixed', 4],
      ['eol-crlf-separator-lf-headers', 2],
      ['from-unescaped-body-lines', 2],
      ['eof-without-newline', 2],
      ['empty/Inbox', 0],
    ])('reads %s as %i messages', async (name, count) => {
      const { messages, anomalies } = await readAll(fixture(name), {
        chunkSize,
      });
      expect(messages).toHaveLength(count);
      expect(anomalies).toEqual([]);
    });
  },
);

describe.each([1, 7, DEFAULT_CHUNK_SIZE])(
  'bare From lines, chunkSize %i',
  (chunkSize) => {
    it('keeps a bare From line before a body line in its message', async () => {
      const { messages, anomalies } = await readAll(
        utf8('From \nA: 1\n\nbody\nFrom \nmore body\n'),
        { chunkSize },
      );
      expect(messages).toHaveLength(1);
      expect(text(elementAt(messages, 0).bytes)).toBe(
        'A: 1\n\nbody\nFrom \nmore body\n',
      );
      expect(anomalies).toEqual([]);
    });

    it('keeps a bare From line with CRLF before a body line in its message', async () => {
      const { messages } = await readAll(
        utf8('From \r\nA: 1\r\n\r\nFrom \r\nmore\r\n'),
        { chunkSize },
      );
      expect(messages.map(({ length }) => length)).toEqual([21]);
    });

    it('keeps a bare From line at the end of the file in the last message', async () => {
      const { messages } = await readAll(utf8('From \nA: 1\n\nFrom \n'), {
        chunkSize,
      });
      expect(text(elementAt(messages, 0).bytes)).toBe('A: 1\n\nFrom \n');
    });

    it('does not start a message at a bare From line before another separator', async () => {
      const { messages, anomalies } = await readAll(
        utf8('From \nFrom \nA: 1\n'),
        { chunkSize },
      );
      expect(anomalies).toEqual([
        { offset: 0, kind: 'missing-leading-separator' },
      ]);
      expect(
        messages.map(({ offset, length }) => ({ offset, length })),
      ).toEqual([{ offset: 12, length: 5 }]);
    });

    it('starts a message at a bare From line before a header line', async () => {
      const { messages } = await readAll(
        utf8('From \nA: 1\n\nbody\nFrom \nB: 2\n'),
        { chunkSize },
      );
      expect(
        messages.map(({ offset, length }) => ({ offset, length })),
      ).toEqual([
        { offset: 6, length: 11 },
        { offset: 23, length: 5 },
      ]);
    });

    it('starts an empty message at a bare From line before a dated separator that is also header-shaped', async () => {
      const { messages, anomalies } = await readAll(
        utf8('From \nFrom : Mon Aug 14 11:23:45 2017\nA: 1\n'),
        { chunkSize },
      );
      expect(anomalies).toEqual([]);
      expect(
        messages.map(({ offset, length }) => ({ offset, length })),
      ).toEqual([
        { offset: 6, length: 0 },
        { offset: 38, length: 5 },
      ]);
    });
  },
);

describe('mboxReader', () => {
  it('declares format mbox and no receivedAt', async () => {
    expect(mboxReader.format).toBe('mbox');
    const { messages } = await readAll(utf8('From \nA: 1\n'));
    expect(messages[0]).not.toHaveProperty('receivedAt');
  });

  it('carries the separator date as receivedAt', async () => {
    const { messages } = await readAll(
      rawMboxFile([
        { separator: SEPARATORS.dash, message: utf8('A: 1\n') },
        { separator: SEPARATORS.tokenNoYear, message: utf8('B: 2\n') },
      ]),
    );
    expect(messages[0]?.receivedAt).toBe(1502709825);
    expect(messages[1]).not.toHaveProperty('receivedAt');
  });

  it('places offsets and lengths exactly', async () => {
    const { messages } = await readAll(utf8('From \nA: 1\n\nFrom \nB: 2\n'));
    expect(messages.map(({ offset, length }) => ({ offset, length }))).toEqual([
      { offset: 6, length: 6 },
      { offset: 18, length: 5 },
    ]);
  });

  it('ends the last message at EOF without a newline', async () => {
    const source = fixture('eof-without-newline');
    const { messages } = await readAll(source);
    const last = defined(messages.at(-1), 'a last message');
    expect(last.offset + last.length).toBe(source.length);
    expect(text(last.bytes.subarray(-13))).toBe('a@example.org');
  });

  it('keeps a truncated separator line in the last message', async () => {
    const source = rawMboxFile([
      {
        separator: 'From - Mon Aug 14 11:23:45 2017',
        message: plainMessage({ subject: 'cut', eol: 'lf' }),
      },
    ]);
    const truncated = new Uint8Array([...source, ...utf8('From - Mon Aug')]);
    const { messages } = await readAll(truncated);
    expect(messages).toHaveLength(1);
    expect(text(elementAt(messages, 0).bytes.subarray(-14))).toBe(
      'From - Mon Aug',
    );
  });

  it('yields an empty message between adjacent separators', async () => {
    const { messages } = await readAll(
      utf8(
        'From - Mon Aug 14 11:23:45 2017\nFrom - Mon Aug 14 11:23:45 2017\nA: 1\n',
      ),
    );
    expect(messages.map((message) => message.length)).toEqual([0, 5]);
  });

  it('reports bytes before the first separator once', async () => {
    const { messages, anomalies } = await readAll(
      utf8('junk\nmore\nFrom \nA: 1\n'),
    );
    expect(anomalies).toEqual([
      { offset: 0, kind: 'missing-leading-separator' },
    ]);
    expect(messages.map(({ offset }) => offset)).toEqual([16]);
  });

  it('reports a file without any separator', async () => {
    const { messages, anomalies } = await readAll(utf8('junk\nmore\n'));
    expect(anomalies).toEqual([
      { offset: 0, kind: 'missing-leading-separator' },
    ]);
    expect(messages).toEqual([]);
  });

  it('leaves >From lines escaped', async () => {
    const { messages } = await readAll(fixture('from-escaping'));
    const body = text(elementAt(messages, 0).bytes);
    expect(body).toContain('\n>From here\n');
    expect(body).toContain('\n>>From there\n');
  });

  it('splits at any line that looks like a separator, whatever follows the time', async () => {
    // Known false positive: the separator rule accepts any text after the time.
    const source = utf8(
      'From a@example.org Mon Aug 14 11:23:45 2017\nA: 1\n\nFrom b@example.org Mon Aug 14 11:23 and more text\nbody\n',
    );
    const { messages } = await readAll(source);
    expect(messages).toHaveLength(2);
  });

  describe('flags', () => {
    it('reads X-Mozilla-Status per message in fixture order', async () => {
      const { messages } = await readAll(fixture('mozilla-status'));
      expect(messages.map((message) => message.flags)).toEqual([
        UNKNOWN_FLAGS,
        known(),
        known({ read: true }),
        known({ read: true, answered: true }),
        known({ read: true, flagged: true }),
        known({ read: true, deleted: true }),
        known({ read: true, forwarded: true }),
        UNKNOWN_FLAGS,
      ]);
    });

    it('matches the header name case-insensitively', async () => {
      const { messages } = await readAll(
        utf8('From \nx-mozilla-status: 0001\n\nbody\n'),
      );
      expect(elementAt(messages, 0).flags).toEqual(known({ read: true }));
    });

    it('takes the first X-Mozilla-Status header', async () => {
      const { messages } = await readAll(
        utf8('From \nX-Mozilla-Status: 0001\nX-Mozilla-Status: 0009\n\n'),
      );
      expect(elementAt(messages, 0).flags).toEqual(known({ read: true }));
    });

    it('handles CRLF header lines', async () => {
      const { messages } = await readAll(
        utf8('From \r\nX-Mozilla-Status: 0003\r\n\r\nbody\r\n'),
      );
      expect(elementAt(messages, 0).flags).toEqual(
        known({ read: true, answered: true }),
      );
    });

    it('reads flags from the top header block only', async () => {
      const multipart = await readAll(fixture('multipart'));
      expect(
        defined(multipart.messages.at(-1), 'a last message').flags,
      ).toEqual(UNKNOWN_FLAGS);

      const body = plainMessage({
        subject: 'q',
        eol: 'lf',
        body: ['X-Mozilla-Status: 0009'],
      });
      const { messages } = await readAll(
        rawMboxFile([{ separator: 'From ', message: body }]),
      );
      expect(elementAt(messages, 0).flags).toEqual(UNKNOWN_FLAGS);
    });

    it('leaves a headers-only message without a blank line unknown', async () => {
      const { messages } = await readAll(
        rawMboxFile([
          {
            separator: 'From ',
            message: FIXTURE_MESSAGES.headersOnly('lf'),
            endsWithBlankLine: false,
          },
        ]),
      );
      expect(elementAt(messages, 0).flags).toEqual(UNKNOWN_FLAGS);
    });
  });

  describe.each([65536, 1024 * 1024])(
    'large message, chunkSize %i',
    (chunkSize) => {
      it('reads a 5 MB message across many chunks', async () => {
        const source = largeMessageMbox();
        const { messages, anomalies } = await readAll(source, { chunkSize });
        expect(anomalies).toEqual([]);
        expect(messages).toHaveLength(1);
        const { offset, length, bytes } = elementAt(messages, 0);
        expect(offset + length).toBe(source.length);
        expect(Buffer.compare(bytes, source.subarray(offset))).toBe(0);
      });
    },
  );

  it('returns a fresh buffer of exactly length bytes', async () => {
    const { messages } = await readAll(fixture('separator-dash-date'), {
      chunkSize: 3,
    });
    for (const { length, bytes } of messages) {
      expect(bytes.byteLength).toBe(length);
      expect(bytes.buffer.byteLength).toBe(length);
    }
  });

  it('stops with the abort reason', async () => {
    const reason = new Error('stop');
    const controller = new AbortController();
    const messages = mboxReader.read(toBlob(fixture('separator-dash-date')), {
      signal: controller.signal,
    });
    const iterator = messages[Symbol.asyncIterator]();
    await iterator.next();
    controller.abort(reason);
    await expect(iterator.next()).rejects.toBe(reason);
  });

  it('rejects an invalid chunk size', async () => {
    await expect(
      collect(mboxReader.read(toBlob(latin1('From \n')), { chunkSize: 0 })),
    ).rejects.toBeInstanceOf(RangeError);
  });
});
