import { describe, expect, it } from 'vitest';
import { sniffMailboxFormat } from '../../../../src/core/archive/sniff';
import { isMboxSeparator } from '../../../../src/core/readers/mbox/separator';
import { FIXTURE_SETS } from '../../../../scripts/fixtures/archiveTrees';
import {
  BOGUS_CHARSETS,
  FIXTURE_MESSAGES,
  NON_SEPARATOR_FROM_LINES,
  SEPARATORS,
  bogusCharsetMessage,
  largeAttachmentMessage,
  largeMessageMbox,
  latin1,
  messageBytes,
  plainMessage,
  rawMboxFile,
  utf8,
  MBOX_CASES,
} from '../../../../scripts/fixtures/mboxCases';

// TextDecoder('latin1') is windows-1252, which maps 0x80-0x9F to other code points.
function text(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
}

function bytesOf(path: string): Uint8Array {
  const bytes = MBOX_CASES.get(path);
  if (!bytes) throw new Error(`${path} is not a mbox case`);
  return bytes;
}

function separatorCount(bytes: Uint8Array): number {
  return text(bytes)
    .split(/\r?\n/)
    .filter((line) => isMboxSeparator(line)).length;
}

describe('latin1', () => {
  it('maps code points to bytes', () => {
    expect([...latin1('\xfc\x80')]).toEqual([0xfc, 0x80]);
  });

  it('rejects code points above 0xFF', () => {
    expect(() => latin1('€')).toThrow(RangeError);
  });
});

describe('messageBytes', () => {
  it('ends every line with the EOL', () => {
    expect(text(messageBytes(['A: 1', latin1('B: \xfc')], 'crlf'))).toBe(
      'A: 1\r\nB: \xfc\r\n',
    );
  });
});

describe('rawMboxFile', () => {
  it('writes separator, message and a blank line', () => {
    const bytes = rawMboxFile([
      { separator: 'From ', message: utf8('A: 1\n') },
    ]);
    expect(text(bytes)).toBe('From \nA: 1\n\n');
  });

  it('uses the entry EOL for the separator and the blank line', () => {
    const bytes = rawMboxFile([
      { separator: 'From ', message: utf8('A: 1\r\n'), eol: 'crlf' },
    ]);
    expect(text(bytes)).toBe('From \r\nA: 1\r\n\r\n');
  });

  it('can end right after the message', () => {
    const bytes = rawMboxFile([
      { separator: 'From ', message: utf8('A: 1'), endsWithBlankLine: false },
    ]);
    expect(text(bytes)).toBe('From \nA: 1');
  });
});

describe('plainMessage', () => {
  it('writes the headers in order with a slug Message-ID', () => {
    const lines = text(plainMessage({ subject: 'Hello, World!' })).split(
      '\r\n',
    );
    expect(lines.map((line) => line.split(':')[0])).toEqual([
      'From',
      'To',
      'Cc',
      'Subject',
      'Date',
      'Message-ID',
      '',
      'Hello Bob,',
      'see attached.',
      '',
    ]);
    expect(lines[5]).toBe('Message-ID: <hello-world@example.org>');
  });

  it('omits the Message-ID when it is null', () => {
    expect(text(plainMessage({ subject: 's', messageId: null }))).not.toContain(
      'Message-ID',
    );
  });
});

describe('separator constants', () => {
  it.each(Object.entries(SEPARATORS))(
    '%s is accepted by isMboxSeparator',
    (_, line) => {
      expect(isMboxSeparator(line)).toBe(true);
    },
  );

  it('NON_SEPARATOR_FROM_LINES are all rejected', () => {
    for (const line of NON_SEPARATOR_FROM_LINES) {
      expect(isMboxSeparator(line), line).toBe(false);
    }
  });
});

describe('MBOX_CASES', () => {
  it('lists every case from the spec fixture list', () => {
    expect([...MBOX_CASES.keys()]).toEqual([
      'separator-dash-date',
      'separator-bare-crlf',
      'separator-token',
      'separator-mixed',
      'eol-crlf-separator-lf-headers',
      'from-escaping',
      'from-unescaped-body-lines',
      'multipart',
      'charsets',
      'rfc2047-headers',
      'raw-8bit-headers',
      'mozilla-status',
      'duplicates',
      'missing-message-id',
      'nul-in-body',
      'eof-without-newline',
      'empty/Inbox',
      'empty/Inbox.msf',
    ]);
  });

  it('is registered as the mbox-cases fixture set', () => {
    expect(FIXTURE_SETS['mbox-cases']).toBe(MBOX_CASES);
  });

  it.each([
    ['separator-dash-date', 3],
    ['separator-bare-crlf', 3],
    ['separator-token', 3],
    ['separator-mixed', 4],
    ['eol-crlf-separator-lf-headers', 2],
    ['from-escaping', 1],
    ['from-unescaped-body-lines', 2],
    ['multipart', 5],
    ['charsets', 15],
    ['rfc2047-headers', 6],
    ['raw-8bit-headers', 4],
    ['mozilla-status', 8],
    ['duplicates', 3],
    ['missing-message-id', 1],
    ['nul-in-body', 1],
    ['eof-without-newline', 2],
  ])(
    '%s holds %i messages and no body line that looks like a separator',
    (path, count) => {
      const bytes = bytesOf(path);
      expect(separatorCount(bytes)).toBe(count);
      expect(sniffMailboxFormat(bytes)).toBe('mbox');
    },
  );

  it('writes an empty mailbox with its .msf', () => {
    expect(bytesOf('empty/Inbox').byteLength).toBe(0);
    expect(text(bytesOf('empty/Inbox.msf'))).toMatch(/^\/\/ <!-- <mdb:mork/);
  });

  it('mixes separator dialects and EOLs per message', () => {
    const lines = text(bytesOf('separator-mixed')).split('\n');
    const separators = lines.filter((line) =>
      isMboxSeparator(line.replace(/\r$/, '')),
    );
    expect(separators.map((line) => line.endsWith('\r'))).toEqual([
      false,
      true,
      false,
      true,
    ]);
  });

  it('ends eof-without-newline inside the header block, without any line break', () => {
    expect(
      text(bytesOf('eof-without-newline')).endsWith('From: a@example.org'),
    ).toBe(true);
  });

  it('writes a NUL byte in nul-in-body', () => {
    expect(bytesOf('nul-in-body')).toContain(0);
  });

  it('keeps raw 8-bit bytes in raw-8bit-headers', () => {
    expect(text(bytesOf('raw-8bit-headers'))).toContain(
      'Subject: Gr\xfc\xdfe \x80',
    );
  });

  it('writes every status value in mozilla-status', () => {
    const statuses = text(bytesOf('mozilla-status'))
      .split('\n')
      .filter((line) => line.startsWith('X-Mozilla-Status:'));
    expect(statuses).toEqual(
      ['0000', '0001', '0003', '0005', '0009', '1001', 'zzzz'].map(
        (value) => `X-Mozilla-Status: ${value}`,
      ),
    );
  });

  it('has no Message-ID header in missing-message-id', () => {
    expect(text(bytesOf('missing-message-id'))).not.toContain('Message-ID');
  });

  it('contains no address outside example.org', () => {
    for (const [path, bytes] of MBOX_CASES) {
      for (const match of text(bytes).matchAll(/@[\w.-]+/g)) {
        expect(match[0], path).toMatch(/@example\.org$/);
      }
    }
  });
});

describe('fixture messages', () => {
  it.each(Object.entries(FIXTURE_MESSAGES))(
    '%s is identical across two builds',
    (_, build) => {
      expect(build('lf')).toEqual(build('lf'));
    },
  );

  it.each(Object.entries(FIXTURE_MESSAGES))(
    '%s uses only the requested EOL',
    (name, build) => {
      expect(text(build('lf')), name).not.toContain('\r');
      expect(text(build('crlf')).replaceAll('\r\n', ''), name).not.toMatch(
        /[\r\n]/,
      );
    },
  );

  it('keeps the forwarded message status inside the body', () => {
    const lines = text(FIXTURE_MESSAGES.forwardedInline('lf')).split('\n');
    expect(lines.filter((line) => line.startsWith('X-Mozilla-Status'))).toEqual(
      ['X-Mozilla-Status: 0009'],
    );
    expect(lines.indexOf('X-Mozilla-Status: 0009')).toBeGreaterThan(
      lines.indexOf(''),
    );
  });

  it('writes one message per bogus charset label', () => {
    for (const label of BOGUS_CHARSETS) {
      expect(text(bogusCharsetMessage(label, 'lf'))).toContain(
        `Content-Type: text/plain; charset=${label}\n`,
      );
    }
  });
});

describe('large message', () => {
  it('wraps the base64 payload at 76 characters', () => {
    const lines = text(largeAttachmentMessage(1000, 'lf')).split('\n');
    const start = lines.indexOf('Content-Transfer-Encoding: base64') + 2;
    const payload = lines.slice(start, lines.indexOf('--outer--'));
    expect(payload.slice(0, -1).every((line) => line.length === 76)).toBe(true);
    expect(Buffer.from(payload.join(''), 'base64').length).toBe(1000);
  });

  it('is built in memory at 5 MiB and kept out of the fixture set', () => {
    expect(largeMessageMbox().byteLength).toBeGreaterThan(5 * 1024 * 1024);
    expect([...MBOX_CASES.keys()].some((key) => key.includes('large'))).toBe(
      false,
    );
  });
});
