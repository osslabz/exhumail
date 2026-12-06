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
      'truncated-attachment',
      'truncated-headers',
      'broken-mime',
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
    ['charsets', 20],
    ['rfc2047-headers', 7],
    ['raw-8bit-headers', 4],
    ['mozilla-status', 8],
    ['duplicates', 3],
    ['missing-message-id', 1],
    ['nul-in-body', 1],
    ['eof-without-newline', 2],
    ['truncated-attachment', 2],
    ['truncated-headers', 2],
    ['broken-mime', 5],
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

  it('ends truncated-attachment inside a base64 line, before the closing boundary', () => {
    const content = text(bytesOf('truncated-attachment'));
    expect(content).toContain('filename="report.pdf"');
    expect(content).not.toContain('--outer--');
    const lastLine = content.slice(content.lastIndexOf('\n') + 1);
    expect(lastLine).toMatch(/^[A-Za-z0-9+/]+$/);
    expect(lastLine.length % 4).not.toBe(0);
  });

  it('ends truncated-headers inside the header line after the subject', () => {
    const lines = text(bytesOf('truncated-headers')).split('\n');
    expect(lines.at(-2)).toBe('Subject: cut headers');
    expect(lines.at(-1)).toMatch(/^Date: \S/);
  });

  it('keeps every defect in broken-mime', () => {
    const content = text(bytesOf('broken-mime'));
    expect(content).toContain('Content-Type: multipart/mixed\n');
    expect(content).toContain('boundary="alt"');
    expect(content).not.toContain('--alt--');
    expect(content).toMatch(/^[A-Za-z0-9+/]+!![A-Za-z0-9+/]+=*$/m);
    expect(content).toContain('=ZZ mimeecho');
    expect(content).toContain('Content-Transfer-Encoding: x-unknown\n');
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

  it.each([
    ['bodyShiftJis', 'shift_jis', '日本語'],
    ['bodyIso2022Jp', 'iso-2022-jp', '日本語'],
    ['bodyEucKr', 'euc-kr', '한국어'],
    ['bodyGb2312', 'gb2312', '中文邮件'],
    ['bodyBig5', 'big5', '中文郵件'],
  ] as const)(
    'writes the %s body as %s bytes of %s',
    (name, label, decoded) => {
      const message = FIXTURE_MESSAGES[name]('lf');
      const bodyStart = text(message).indexOf('\n\n') + 2;
      expect(text(message)).toContain(
        `Content-Type: text/plain; charset=${label}\n`,
      );
      expect(
        new TextDecoder(label).decode(message.subarray(bodyStart, -1)),
      ).toBe(decoded);
    },
  );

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

describe('catalog quirks in the generated bytes', () => {
  function linesOf(path: string): string[] {
    return text(bytesOf(path)).split('\n');
  }

  function headerValues(path: string, name: string): string[] {
    const prefix = `${name}: `;
    return linesOf(path)
      .map((line) => line.replace(/\r$/, ''))
      .filter((line) => line.startsWith(prefix))
      .map((line) => line.slice(prefix.length));
  }

  it('from-escaping holds the four escaped lines exactly', () => {
    expect(linesOf('from-escaping')).toEqual(
      expect.arrayContaining([
        '>From here',
        '>>From there',
        '> From quoted',
        '>Fromage',
      ]),
    );
  });

  it('charsets holds every label, the CTEs and the 0x80 and 0xA4 bytes', () => {
    expect(headerValues('charsets', 'Content-Type')).toEqual(
      [
        'utf-8',
        'iso-8859-1',
        'iso-8859-15',
        'windows-1252',
        'windows-1251',
        'koi8-r',
        'unicode-1-1-utf-7',
        ...BOGUS_CHARSETS,
        'iso-8859-1',
        'iso-8859-1',
        'shift_jis',
        'iso-2022-jp',
        'euc-kr',
        'gb2312',
        'big5',
      ].map((label) => `text/plain; charset=${label}`),
    );
    expect(headerValues('charsets', 'Content-Transfer-Encoding')).toEqual([
      'quoted-printable',
      '8bit',
      'text',
      'utf-8',
    ]);
    const lines = linesOf('charsets');
    expect(lines).toContain('\xa4 5');
    expect(lines).toContain('\x80 5 \x93q\x94');
    expect(lines).toContain('Hi +AOQ-');
  });

  it('rfc2047-headers holds the encoded words and the filename parameter', () => {
    expect(headerValues('rfc2047-headers', 'Subject')).toEqual(
      expect.arrayContaining([
        '=?iso-8859-1?Q?Gr=FC=DFe?=',
        '=?utf-8?Q?Gr=C3=BC=C3=9Fe?=',
        '=?windows-1251?B?z/Do4uXy?=',
        '=?koi8-r?B?8NLJ18XU?=',
        '=?utf-8?Q?a?= =?utf-8?Q?b?=',
        '=?ISO-2022-JP?B?GyRCN29MPhsoQg==?=',
      ]),
    );
    expect(headerValues('rfc2047-headers', 'From')).toContain(
      '=?utf-8?B?SsO8cmdlbg==?= <j@example.org>',
    );
    expect(text(bytesOf('rfc2047-headers'))).toContain(
      "filename*=utf-8''R%C3%A9sum%C3%A9.pdf",
    );
  });

  it('multipart holds the boundaries and the cid part', () => {
    const content = text(bytesOf('multipart'));
    for (const expected of [
      'Content-Type: multipart/mixed; boundary="outer"',
      'Content-Type: multipart/related; boundary="inner"',
      'Content-Type: multipart/alternative; boundary="alt"',
      'Content-ID: <img1@example.org>',
      '<img src="cid:img1@example.org">',
      '--inner--',
      '--outer--',
      '--alt--',
    ]) {
      expect(content, expected).toContain(expected);
    }
  });

  it('duplicates repeats one Message-ID with status 0001, then 0009', () => {
    const ids = headerValues('duplicates', 'Message-ID');
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
    expect(headerValues('duplicates', 'X-Mozilla-Status')).toEqual([
      '0001',
      '0009',
    ]);
  });

  it('separator-bare-crlf is CRLF throughout', () => {
    const content = text(bytesOf('separator-bare-crlf'));
    expect(content.startsWith('From \r\n')).toBe(true);
    expect(content.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
  });

  it('separator-dash-date carries both status headers on every message', () => {
    expect(headerValues('separator-dash-date', 'X-Mozilla-Status')).toEqual([
      '0001',
      '0001',
      '0001',
    ]);
    expect(headerValues('separator-dash-date', 'X-Mozilla-Status2')).toEqual([
      '00000000',
      '00000000',
      '00000000',
    ]);
  });

  it('eol-crlf-separator-lf-headers has CRLF separators over LF messages', () => {
    const content = text(bytesOf('eol-crlf-separator-lf-headers'));
    expect(content.startsWith(`${SEPARATORS.dash}\r\nFrom: `)).toBe(true);
    expect(content).toContain('see attached.\n\r\n');
    expect(content.match(/\r\n/g)).toHaveLength(4);
  });

  it('raw-8bit-headers holds koi8-r, mixed and Latin-1 From bytes', () => {
    const raw = text(bytesOf('raw-8bit-headers'));
    expect(raw).toContain('From: J\xfcrgen M\xfcller <j@example.org>');
    expect(raw).toContain('Subject: \xf0\xd2\xc9\xd7\xc5\xd4\n');
    expect(raw).toContain('charset=koi8-r');
    expect(raw).toContain(text(utf8('Subject: Grüße\n')));
    expect(raw).toContain('From: J\xfcrgen <j@example.org>');
  });
});
