import { elementAt } from '../../src/core/indexedAccess.ts';
import { concat, MORK_HEADER, type Eol } from './mbox.ts';
import type { FixtureTree } from './writeFixtureTree.ts';

type Line = string | Uint8Array;

export interface RawMboxEntry {
  /** Written verbatim as the separator line, without its line break. */
  separator: string;
  /** Raw message bytes, including their own line breaks. */
  message: Uint8Array;
  /** Line break after the separator and after the blank line; defaults to `lf`. */
  eol?: Eol;
  /** Set to false to end the file right after `message`. */
  endsWithBlankLine?: boolean;
}

export const SEPARATORS = {
  dash: 'From - Mon Aug 14 11:23:45 2017',
  dashPaddedDay: 'From - Thu Oct  1 09:05:00 2015',
  bare: 'From ',
  token: 'From MAILER-DAEMON Fri Jul  8 12:08:34 2011',
  tokenNoYear: 'From someone@example.org Sat Jan  3 01:05:34',
  tokenNoSeconds: 'From sender@example.org Mon Aug 14 11:23 2017',
} as const;

/** Lines starting with `From` that `isMboxSeparator` rejects. */
export const NON_SEPARATOR_FROM_LINES = [
  'From the desk of Ann',
  'From the start',
  'From: someone@example.org',
  'From  ',
  'From - yesterday',
  'Fromage',
  'From - Mon Aug 14 2017',
  'From',
  'From  x',
  'From -',
  'From - ',
  'From - Mon Aug 14',
  'From - Xyz Aug 14 11:23:45 2017',
  'From - Mon Foo 14 11:23:45 2017',
] as const;

export const BOGUS_CHARSETS = [
  'uk-ascii',
  'deu',
  'this',
  '8',
  'unicode',
  'binary',
] as const;

const LINE_BREAK: Record<Eol, string> = { lf: '\n', crlf: '\r\n' };

const encoder = new TextEncoder();

export function utf8(text: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(text);
}

/** Maps each code point to one byte. */
export function latin1(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) {
    const codePoint = text.charCodeAt(index);
    if (codePoint > 0xff) {
      throw new RangeError(`U+${codePoint.toString(16)} does not fit a byte`);
    }
    bytes[index] = codePoint;
  }
  return bytes;
}

/** Every line plus `eol`. String lines are UTF-8, byte lines are copied raw. */
export function messageBytes(
  lines: readonly Line[],
  eol: Eol,
): Uint8Array<ArrayBuffer> {
  const lineBreak = utf8(LINE_BREAK[eol]);
  return concat(
    lines.flatMap((line) => [
      typeof line === 'string' ? utf8(line) : line,
      lineBreak,
    ]),
  );
}

export function rawMboxFile(
  entries: readonly RawMboxEntry[],
): Uint8Array<ArrayBuffer> {
  return concat(
    entries.map(
      ({ separator, message, eol = 'lf', endsWithBlankLine = true }) => {
        const lineBreak = utf8(LINE_BREAK[eol]);
        return concat([
          utf8(separator),
          lineBreak,
          message,
          endsWithBlankLine ? lineBreak : new Uint8Array(0),
        ]);
      },
    ),
  );
}

function slug(subject: string): string {
  return subject
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '');
}

function defaultMessageId(subject: Line): string {
  if (typeof subject !== 'string') {
    throw new TypeError('A byte subject needs an explicit messageId');
  }
  return `<${slug(subject)}@example.org>`;
}

function header(name: string, value: Line): Line {
  return typeof value === 'string'
    ? `${name}: ${value}`
    : concat([utf8(`${name}: `), value]);
}

interface PlainMessageOptions {
  subject: Line;
  from?: Line;
  /** `null` omits the header; the default is derived from the subject. */
  messageId?: string | null;
  eol?: Eol;
  extraHeaders?: readonly Line[];
  body?: readonly Line[];
}

// Takes byte lines, which the string-based simpleMessage in mbox.ts cannot carry (raw 8-bit headers, NUL).
export function plainMessage({
  subject,
  from = 'Alice Example <alice@example.org>',
  messageId,
  eol = 'crlf',
  extraHeaders = [],
  body = ['Hello Bob,', 'see attached.'],
}: PlainMessageOptions): Uint8Array {
  const id = messageId === undefined ? defaultMessageId(subject) : messageId;
  return messageBytes(
    [
      header('From', from),
      'To: Bob <bob@example.org>, carol@example.org',
      'Cc: Team: dave@example.org, Eve <eve@example.org>;',
      header('Subject', subject),
      'Date: Mon, 14 Aug 2017 11:23:45 +0200',
      ...(id === null ? [] : [`Message-ID: ${id}`]),
      ...extraHeaders,
      '',
      ...body,
    ],
    eol,
  );
}

function textMessage(
  subject: string,
  charset: string,
  body: Line,
  eol: Eol,
  transferEncoding?: string,
): Uint8Array {
  return plainMessage({
    subject,
    eol,
    extraHeaders: [
      `Content-Type: text/plain; charset=${charset}`,
      ...(transferEncoding === undefined
        ? []
        : [`Content-Transfer-Encoding: ${transferEncoding}`]),
    ],
    body: [body],
  });
}

function multipartMessage(
  subject: string,
  contentType: string,
  boundary: string,
  parts: readonly (readonly Line[])[],
  eol: Eol,
): Uint8Array {
  return plainMessage({
    subject,
    eol,
    extraHeaders: [
      'MIME-Version: 1.0',
      `Content-Type: ${contentType}; boundary="${boundary}"`,
    ],
    body: [
      ...parts.flatMap((part) => [`--${boundary}`, ...part]),
      `--${boundary}--`,
    ],
  });
}

function htmlPart(html: string): string[] {
  return ['Content-Type: text/html; charset=utf-8', '', html];
}

function plainPart(text: string): string[] {
  return ['Content-Type: text/plain; charset=utf-8', '', text];
}

function relatedPart(boundary: string): string[] {
  return [
    `Content-Type: multipart/related; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    ...htmlPart('<p>Hi <img src="cid:img1@example.org"></p>'),
    `--${boundary}`,
    'Content-Type: image/png',
    'Content-Transfer-Encoding: base64',
    'Content-ID: <img1@example.org>',
    '',
    'iVBORw0KGgo=',
    `--${boundary}--`,
  ];
}

const RESUME_PDF_PART = [
  'Content-Type: application/pdf',
  "Content-Disposition: attachment; filename*=utf-8''R%C3%A9sum%C3%A9.pdf",
  'Content-Transfer-Encoding: base64',
  '',
  'JVBERi0xLjQK',
];

export type FixtureMessageName =
  | 'rfc2047Latin1Q'
  | 'rfc2047Utf8'
  | 'rfc2047Windows1251'
  | 'rfc2047Koi8r'
  | 'rfc2047Adjacent'
  | 'rfc2047Filename'
  | 'rfc2047Iso2022Jp'
  | 'raw8bitLatin1'
  | 'raw8bitUtf8'
  | 'raw8bitMixed'
  | 'raw8bitKoi8r'
  | 'bodyUtf8Qp'
  | 'bodyIso88591'
  | 'bodyIso885915'
  | 'bodyWindows1252'
  | 'bodyWindows1251'
  | 'bodyKoi8r'
  | 'bodyUtf7'
  | 'bodyShiftJis'
  | 'bodyIso2022Jp'
  | 'bodyEucKr'
  | 'bodyGb2312'
  | 'bodyBig5'
  | 'bodyCteText'
  | 'bodyCteUtf8'
  | 'multipartAlternative'
  | 'multipartAttachmentsCid'
  | 'inlineImageOnly'
  | 'htmlOnly'
  | 'forwardedInline'
  | 'escapedFrom'
  | 'unescapedFromBody'
  | 'nulInBody'
  | 'headersOnly'
  | 'mimeNoBoundary'
  | 'mimeMissingClose'
  | 'mimeBadBase64'
  | 'mimeBadQuotedPrintable'
  | 'mimeUnknownEncoding';

export const FIXTURE_MESSAGES: Readonly<
  Record<FixtureMessageName, (eol?: Eol) => Uint8Array>
> = {
  rfc2047Latin1Q: (eol = 'crlf') =>
    plainMessage({ subject: '=?iso-8859-1?Q?Gr=FC=DFe?=', eol }),
  rfc2047Utf8: (eol = 'crlf') =>
    plainMessage({
      from: '=?utf-8?B?SsO8cmdlbg==?= <j@example.org>',
      subject: '=?utf-8?Q?Gr=C3=BC=C3=9Fe?=',
      eol,
    }),
  rfc2047Windows1251: (eol = 'crlf') =>
    plainMessage({ subject: '=?windows-1251?B?z/Do4uXy?=', eol }),
  rfc2047Koi8r: (eol = 'crlf') =>
    plainMessage({ subject: '=?koi8-r?B?8NLJ18XU?=', eol }),
  rfc2047Adjacent: (eol = 'crlf') =>
    plainMessage({ subject: '=?utf-8?Q?a?= =?utf-8?Q?b?=', eol }),
  rfc2047Filename: (eol = 'crlf') =>
    multipartMessage(
      'RFC 2047 filename',
      'multipart/mixed',
      'outer',
      [plainPart('see attached'), RESUME_PDF_PART],
      eol,
    ),
  rfc2047Iso2022Jp: (eol = 'crlf') =>
    plainMessage({ subject: '=?ISO-2022-JP?B?GyRCN29MPhsoQg==?=', eol }),

  raw8bitLatin1: (eol = 'crlf') =>
    plainMessage({
      from: latin1('J\xfcrgen M\xfcller <j@example.org>'),
      subject: latin1('Gr\xfc\xdfe \x80 \x93Zitat\x94'),
      messageId: '<raw-8bit-latin1@example.org>',
      eol,
    }),
  raw8bitUtf8: (eol = 'crlf') =>
    plainMessage({
      subject: utf8('Grüße 🤓'),
      messageId: '<raw-8bit-utf8@example.org>',
      eol,
    }),
  raw8bitMixed: (eol = 'crlf') =>
    plainMessage({
      from: latin1('J\xfcrgen <j@example.org>'),
      subject: utf8('Grüße'),
      messageId: '<raw-8bit-mixed@example.org>',
      eol,
    }),
  raw8bitKoi8r: (eol = 'crlf') =>
    plainMessage({
      subject: latin1('\xf0\xd2\xc9\xd7\xc5\xd4'),
      messageId: '<raw-8bit-koi8-r@example.org>',
      eol,
      extraHeaders: ['Content-Type: text/plain; charset=koi8-r'],
      body: [latin1('\xf0\xd2\xc9\xd7\xc5\xd4')],
    }),

  bodyUtf8Qp: (eol = 'crlf') =>
    textMessage(
      'body utf-8 qp',
      'utf-8',
      'Gr=C3=BC=C3=9Fe',
      eol,
      'quoted-printable',
    ),
  bodyIso88591: (eol = 'crlf') =>
    textMessage(
      'body iso-8859-1',
      'iso-8859-1',
      latin1('Gr\xfc\xdfe'),
      eol,
      '8bit',
    ),
  bodyIso885915: (eol = 'crlf') =>
    textMessage('body iso-8859-15', 'iso-8859-15', latin1('\xa4 5'), eol),
  bodyWindows1252: (eol = 'crlf') =>
    textMessage(
      'body windows-1252',
      'windows-1252',
      latin1('\x80 5 \x93q\x94'),
      eol,
    ),
  bodyWindows1251: (eol = 'crlf') =>
    textMessage(
      'body windows-1251',
      'windows-1251',
      latin1('\xcf\xf0\xe8\xe2\xe5\xf2'),
      eol,
    ),
  bodyKoi8r: (eol = 'crlf') =>
    textMessage(
      'body koi8-r',
      'koi8-r',
      latin1('\xf0\xd2\xc9\xd7\xc5\xd4'),
      eol,
    ),
  bodyUtf7: (eol = 'crlf') =>
    textMessage('body utf-7', 'unicode-1-1-utf-7', 'Hi +AOQ-', eol),
  bodyShiftJis: (eol = 'crlf') =>
    textMessage(
      'body shift_jis',
      'shift_jis',
      latin1('\x93\xfa\x96\x7b\x8c\xea'),
      eol,
    ),
  bodyIso2022Jp: (eol = 'crlf') =>
    textMessage(
      'body iso-2022-jp',
      'iso-2022-jp',
      latin1('\x1b\x24\x42\x46\x7c\x4b\x5c\x38\x6c\x1b\x28\x42'),
      eol,
    ),
  bodyEucKr: (eol = 'crlf') =>
    textMessage(
      'body euc-kr',
      'euc-kr',
      latin1('\xc7\xd1\xb1\xb9\xbe\xee'),
      eol,
    ),
  bodyGb2312: (eol = 'crlf') =>
    textMessage(
      'body gb2312',
      'gb2312',
      latin1('\xd6\xd0\xce\xc4\xd3\xca\xbc\xfe'),
      eol,
    ),
  bodyBig5: (eol = 'crlf') =>
    textMessage(
      'body big5',
      'big5',
      latin1('\xa4\xa4\xa4\xe5\xb6\x6c\xa5\xf3'),
      eol,
    ),
  bodyCteText: (eol = 'crlf') =>
    textMessage(
      'body cte text',
      'iso-8859-1',
      latin1('hello \xfc'),
      eol,
      'text',
    ),
  bodyCteUtf8: (eol = 'crlf') =>
    textMessage(
      'body cte utf-8',
      'iso-8859-1',
      latin1('hello \xfc'),
      eol,
      'utf-8',
    ),

  multipartAlternative: (eol = 'crlf') =>
    multipartMessage(
      'multipart alternative',
      'multipart/alternative',
      'alt',
      [plainPart('plain text'), htmlPart('<p>html</p>')],
      eol,
    ),
  multipartAttachmentsCid: (eol = 'crlf') =>
    multipartMessage(
      'multipart attachments cid',
      'multipart/mixed',
      'outer',
      [relatedPart('inner'), RESUME_PDF_PART],
      eol,
    ),
  inlineImageOnly: (eol = 'crlf') => {
    const [contentType, , ...body] = relatedPart('inner');
    if (contentType === undefined) {
      throw new Error('A related part starts with its Content-Type line.');
    }
    return plainMessage({
      subject: 'inline image only',
      eol,
      extraHeaders: ['MIME-Version: 1.0', contentType],
      body,
    });
  },
  htmlOnly: (eol = 'crlf') =>
    plainMessage({
      subject: 'html only',
      eol,
      extraHeaders: ['Content-Type: text/html; charset=utf-8'],
      body: [
        '<html><head><title>T</title><style>p{}</style></head><body><p>Hello &amp; <b>world</b></p><script>x()</script></body></html>',
      ],
    }),
  forwardedInline: (eol = 'crlf') =>
    multipartMessage(
      'forwarded inline',
      'multipart/mixed',
      'outer',
      [
        plainPart('outer body'),
        [
          'Content-Type: message/rfc822',
          '',
          'Subject: inner',
          'X-Mozilla-Status: 0009',
          '',
          'inner body',
        ],
      ],
      eol,
    ),

  escapedFrom: (eol = 'crlf') =>
    plainMessage({
      subject: 'escaped from',
      eol,
      body: ['>From here', '>>From there', '> From quoted', '>Fromage'],
    }),
  unescapedFromBody: (eol = 'crlf') =>
    plainMessage({
      subject: 'unescaped from body',
      eol,
      body: NON_SEPARATOR_FROM_LINES,
    }),
  nulInBody: (eol = 'crlf') =>
    plainMessage({
      subject: 'nul in body',
      eol,
      body: [latin1('ab\x00cd')],
    }),
  headersOnly: (eol = 'crlf') =>
    messageBytes(['Subject: s', 'From: a@example.org'], eol),

  mimeNoBoundary: (eol = 'crlf') =>
    plainMessage({
      subject: 'mime no boundary',
      eol,
      extraHeaders: ['MIME-Version: 1.0', 'Content-Type: multipart/mixed'],
      body: ['mimealpha on a plain line', 'and another plain line'],
    }),
  mimeMissingClose: (eol = 'crlf') =>
    plainMessage({
      subject: 'mime missing close',
      eol,
      extraHeaders: [
        'MIME-Version: 1.0',
        'Content-Type: multipart/alternative; boundary="alt"',
      ],
      body: ['--alt', ...plainPart('mimebravo in the only part')],
    }),
  mimeBadBase64: (eol = 'crlf') => {
    const base64 = Buffer.from('mimedelta here').toString('base64');
    const middle = Math.floor(base64.length / 2);
    return textMessage(
      'mime bad base64',
      'utf-8',
      `${base64.slice(0, middle)}!!${base64.slice(middle)}`,
      eol,
      'base64',
    );
  },
  mimeBadQuotedPrintable: (eol = 'crlf') =>
    textMessage(
      'mime bad quoted-printable',
      'utf-8',
      '=ZZ mimeecho after a bad escape',
      eol,
      'quoted-printable',
    ),
  mimeUnknownEncoding: (eol = 'crlf') =>
    textMessage(
      'mime unknown encoding',
      'utf-8',
      'mimefoxtrot in plain text',
      eol,
      'x-unknown',
    ),
};

export function bogusCharsetMessage(
  label: string,
  eol: Eol = 'crlf',
): Uint8Array {
  return textMessage(
    `bogus charset ${label}`,
    label,
    latin1('hello \xfc'),
    eol,
  );
}

/** One `application/octet-stream` attachment of `size` bytes, base64 in 76-character lines. */
export function largeAttachmentMessage(
  size: number,
  eol: Eol = 'crlf',
): Uint8Array {
  const content = Uint8Array.from({ length: size }, (_, index) => index % 251);
  const lines =
    Buffer.from(content)
      .toString('base64')
      .match(/.{1,76}/g) ?? [];
  return multipartMessage(
    'large attachment',
    'multipart/mixed',
    'outer',
    [
      plainPart('see attached'),
      [
        'Content-Type: application/octet-stream',
        'Content-Disposition: attachment; filename="data.bin"',
        'Content-Transfer-Encoding: base64',
        '',
        ...lines,
      ],
    ],
    eol,
  );
}

/** Built in memory only: too big to commit. */
export function largeMessageMbox(): Uint8Array {
  return rawMboxFile([
    {
      separator: SEPARATORS.dash,
      message: largeAttachmentMessage(5 * 1024 * 1024, 'lf'),
    },
  ]);
}

const MOZILLA_STATUS_VALUES = [
  '0000',
  '0001',
  '0003',
  '0005',
  '0009',
  '1001',
  'zzzz',
];

/** One separator for every message, or exactly one separator per message. */
function entries(
  separators: string | readonly string[],
  messages: readonly Uint8Array[],
  eol: Eol = 'lf',
): RawMboxEntry[] {
  if (typeof separators !== 'string' && separators.length !== messages.length) {
    throw new RangeError(
      `${separators.length} separators for ${messages.length} messages`,
    );
  }
  return messages.map((message, index) => ({
    separator:
      typeof separators === 'string'
        ? separators
        : elementAt(separators, index),
    message,
    eol,
  }));
}

function lfMessages(names: readonly FixtureMessageName[]): Uint8Array[] {
  return names.map((name) => FIXTURE_MESSAGES[name]('lf'));
}

function statusMessage(subject: string, status: string | null): Uint8Array {
  return plainMessage({
    subject,
    eol: 'lf',
    extraHeaders:
      status === null
        ? []
        : [`X-Mozilla-Status: ${status}`, 'X-Mozilla-Status2: 00000000'],
  });
}

/** A whole message, then one the file ends in, as an interrupted copy leaves it. */
function cutOffMbox(
  completeSubject: string,
  cutMessage: Uint8Array,
): Uint8Array {
  return rawMboxFile([
    {
      separator: SEPARATORS.dash,
      message: plainMessage({ subject: completeSubject, eol: 'lf' }),
    },
    {
      separator: SEPARATORS.dash,
      message: cutMessage,
      endsWithBlankLine: false,
    },
  ]);
}

function cutAttachmentMessage(): Uint8Array {
  const pdfBase64 = Buffer.from(
    '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n',
  ).toString('base64');
  return plainMessage({
    subject: 'cut attachment',
    eol: 'lf',
    extraHeaders: [
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="outer"',
    ],
    body: [
      '--outer',
      ...plainPart('cutalpha text before the cut'),
      '--outer',
      'Content-Type: application/pdf',
      'Content-Disposition: attachment; filename="report.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      pdfBase64.slice(0, 30),
    ],
  }).subarray(0, -1);
}

function cutHeadersMessage(): Uint8Array {
  return messageBytes(
    [
      'From: Alice Example <alice@example.org>',
      'To: Bob <bob@example.org>',
      'Subject: cut headers',
      'Date: Mon, 14 Aug',
    ],
    'lf',
  ).subarray(0, -1);
}

const mboxCases: ReadonlyArray<readonly [string, Uint8Array]> = [
  [
    'separator-dash-date',
    rawMboxFile(
      entries(
        [SEPARATORS.dash, SEPARATORS.dashPaddedDay, SEPARATORS.dash],
        ['one', 'two', 'three'].map((subject) =>
          statusMessage(subject, '0001'),
        ),
      ),
    ),
  ],
  [
    'separator-bare-crlf',
    rawMboxFile(
      entries(
        SEPARATORS.bare,
        ['one', 'two', 'three'].map((subject) =>
          plainMessage({ subject, eol: 'crlf' }),
        ),
        'crlf',
      ),
    ),
  ],
  [
    'separator-token',
    rawMboxFile(
      entries(
        [SEPARATORS.token, SEPARATORS.tokenNoYear, SEPARATORS.tokenNoSeconds],
        ['one', 'two', 'three'].map((subject) => statusMessage(subject, null)),
      ),
    ),
  ],
  [
    'separator-mixed',
    rawMboxFile([
      {
        separator: SEPARATORS.dash,
        message: plainMessage({ subject: 'one', eol: 'lf' }),
      },
      {
        separator: SEPARATORS.bare,
        message: plainMessage({ subject: 'two', eol: 'crlf' }),
        eol: 'crlf',
      },
      {
        separator: SEPARATORS.token,
        message: plainMessage({ subject: 'three', eol: 'lf' }),
      },
      {
        separator: SEPARATORS.dashPaddedDay,
        message: plainMessage({ subject: 'four', eol: 'crlf' }),
        eol: 'crlf',
      },
    ]),
  ],
  [
    'eol-crlf-separator-lf-headers',
    rawMboxFile(
      entries(
        SEPARATORS.dash,
        ['one', 'two'].map((subject) => plainMessage({ subject, eol: 'lf' })),
        'crlf',
      ),
    ),
  ],
  [
    'from-escaping',
    rawMboxFile(entries(SEPARATORS.dash, lfMessages(['escapedFrom']))),
  ],
  [
    'from-unescaped-body-lines',
    rawMboxFile(
      entries(
        SEPARATORS.bare,
        [
          FIXTURE_MESSAGES.unescapedFromBody('crlf'),
          plainMessage({ subject: 'after', eol: 'crlf' }),
        ],
        'crlf',
      ),
    ),
  ],
  [
    'multipart',
    rawMboxFile(
      entries(
        SEPARATORS.dash,
        lfMessages([
          'multipartAttachmentsCid',
          'multipartAlternative',
          'inlineImageOnly',
          'htmlOnly',
          'forwardedInline',
        ]),
      ),
    ),
  ],
  [
    'charsets',
    rawMboxFile(
      entries(SEPARATORS.dash, [
        ...lfMessages([
          'bodyUtf8Qp',
          'bodyIso88591',
          'bodyIso885915',
          'bodyWindows1252',
          'bodyWindows1251',
          'bodyKoi8r',
          'bodyUtf7',
        ]),
        ...BOGUS_CHARSETS.map((label) => bogusCharsetMessage(label, 'lf')),
        ...lfMessages([
          'bodyCteText',
          'bodyCteUtf8',
          'bodyShiftJis',
          'bodyIso2022Jp',
          'bodyEucKr',
          'bodyGb2312',
          'bodyBig5',
        ]),
      ]),
    ),
  ],
  [
    'rfc2047-headers',
    rawMboxFile(
      entries(
        SEPARATORS.dash,
        lfMessages([
          'rfc2047Latin1Q',
          'rfc2047Utf8',
          'rfc2047Windows1251',
          'rfc2047Koi8r',
          'rfc2047Adjacent',
          'rfc2047Filename',
          'rfc2047Iso2022Jp',
        ]),
      ),
    ),
  ],
  [
    'raw-8bit-headers',
    rawMboxFile(
      entries(
        SEPARATORS.dash,
        lfMessages([
          'raw8bitLatin1',
          'raw8bitUtf8',
          'raw8bitMixed',
          'raw8bitKoi8r',
        ]),
      ),
    ),
  ],
  [
    'mozilla-status',
    rawMboxFile(
      entries(SEPARATORS.dash, [
        statusMessage('no status', null),
        ...MOZILLA_STATUS_VALUES.map((status) =>
          statusMessage(`status ${status}`, status),
        ),
      ]),
    ),
  ],
  [
    'duplicates',
    rawMboxFile(
      entries(SEPARATORS.dash, [
        statusMessage('duplicate a', '0001'),
        statusMessage('duplicate a', '0009'),
        statusMessage('duplicate b', null),
      ]),
    ),
  ],
  [
    'missing-message-id',
    rawMboxFile(
      entries(SEPARATORS.dash, [
        plainMessage({
          subject: 'no message id',
          messageId: null,
          eol: 'lf',
        }),
      ]),
    ),
  ],
  [
    'nul-in-body',
    rawMboxFile(entries(SEPARATORS.dash, lfMessages(['nulInBody']))),
  ],
  [
    'eof-without-newline',
    rawMboxFile([
      {
        separator: SEPARATORS.dash,
        message: plainMessage({ subject: 'complete', eol: 'lf' }),
      },
      {
        separator: SEPARATORS.dashPaddedDay,
        message: FIXTURE_MESSAGES.headersOnly('lf').subarray(0, -1),
        endsWithBlankLine: false,
      },
    ]),
  ],
  ['truncated-attachment', cutOffMbox('complete one', cutAttachmentMessage())],
  ['truncated-headers', cutOffMbox('complete two', cutHeadersMessage())],
  [
    'broken-mime',
    rawMboxFile(
      entries(
        SEPARATORS.dash,
        lfMessages([
          'mimeNoBoundary',
          'mimeMissingClose',
          'mimeBadBase64',
          'mimeBadQuotedPrintable',
          'mimeUnknownEncoding',
        ]),
      ),
    ),
  ],
  ['empty/Inbox', new Uint8Array(0)],
  ['empty/Inbox.msf', MORK_HEADER],
];

export const MBOX_CASES: FixtureTree = new Map(mboxCases);
