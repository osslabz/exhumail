import { mboxFile, simpleMessage, type MboxEntry } from './mbox.ts';
import { PIXEL_PNG_BASE64, REMOTE_ORIGIN } from './remoteContent.ts';
import type { FixtureTree } from './writeFixtureTree.ts';

export const READER_SUBJECTS = {
  html: 'HTML showcase',
  text: 'Plain text note',
  deleted: 'Deleted draft',
  shared: 'Shared message',
  archived: 'Archived only',
} as const;

export const BULK_COUNT = 1200;

/** The 9 bytes `%PDF-1.4\n`. */
export const REPORT_PDF_BASE64 = 'JVBERi0xLjQK';

const BASE64_LINE_LENGTH = 76;
const MINUTE_MS = 60_000;
const BULK_START = Date.UTC(2019, 0, 1);

const HTML_SHOWCASE_BODY = `<html><head><style>@import url("${REMOTE_ORIGIN}/import.css"); .styled { color: rgb(1, 2, 3); }</style></head><body>
<p class="styled" id="styled">Styled paragraph about the Stromrechnung</p>
<p id="inline" style="color: rgb(4, 5, 6); background-image: url('${REMOTE_ORIGIN}/bg.png')">Inline style</p>
<img id="cid-image" alt="cid image" src="cid:pixel@example.com">
<img id="remote-image" alt="remote image" src="${REMOTE_ORIGIN}/pixel.png">
<a id="link" href="https://example.com/page">A link</a>
<script>document.title = 'scripted'</script>
<img id="onerror" alt="" src="data:," onerror="document.title = 'onerror'">
<iframe id="nested" src="${REMOTE_ORIGIN}/frame.html"></iframe>
<link rel="stylesheet" href="${REMOTE_ORIGIN}/link.css">
<base href="${REMOTE_ORIGIN}/">
</body></html>`;

function wrapBase64(base64: string): string[] {
  return base64.match(new RegExp(`.{1,${BASE64_LINE_LENGTH}}`, 'g')) ?? [];
}

function messageId(subject: string): string {
  return `<${subject.toLowerCase().replaceAll(' ', '-')}@example.com>`;
}

function headers(spec: {
  from: string;
  subject: string;
  date: string;
  cc?: string;
  extra?: readonly string[];
}): string[] {
  return [
    `From: ${spec.from}`,
    'To: Bob Example <bob@example.com>',
    ...(spec.cc === undefined ? [] : [`Cc: ${spec.cc}`]),
    `Subject: ${spec.subject}`,
    `Date: ${spec.date}`,
    `Message-ID: ${messageId(spec.subject)}`,
    ...(spec.extra ?? []),
  ];
}

function entry(message: string): MboxEntry {
  const date = /^Date: (.*)$/m.exec(message)?.[1];
  if (date === undefined) throw new Error('message without a Date header');
  return {
    dialect: 'dash-date',
    eol: 'lf',
    envelopeDate: new Date(date),
    message,
  };
}

function htmlShowcase(): string {
  const outer = 'outer-boundary';
  const related = 'related-boundary';
  return [
    ...headers({
      from: 'Ada Example <ada@example.com>',
      cc: 'carol@example.com',
      subject: READER_SUBJECTS.html,
      date: 'Tue, 10 Mar 2020 09:30:00 +0000',
      extra: [
        'MIME-Version: 1.0',
        `Content-Type: multipart/mixed; boundary="${outer}"`,
      ],
    }),
    '',
    `--${outer}`,
    `Content-Type: multipart/related; boundary="${related}"`,
    '',
    `--${related}`,
    'Content-Type: text/html; charset=utf-8',
    '',
    HTML_SHOWCASE_BODY,
    `--${related}`,
    'Content-Type: image/png',
    'Content-Transfer-Encoding: base64',
    'Content-ID: <pixel@example.com>',
    '',
    ...wrapBase64(PIXEL_PNG_BASE64),
    `--${related}--`,
    `--${outer}`,
    'Content-Type: application/pdf',
    'Content-Disposition: attachment; filename="report.pdf"',
    'Content-Transfer-Encoding: base64',
    '',
    REPORT_PDF_BASE64,
    `--${outer}--`,
    '',
  ].join('\n');
}

function plainTextNote(): string {
  return [
    ...headers({
      from: '=?utf-8?Q?J=C3=BCrgen_M=C3=BCller?= <juergen@example.com>',
      subject: READER_SUBJECTS.text,
      date: 'Wed, 11 Mar 2020 10:00:00 +0000',
      extra: [
        'X-Mozilla-Status: 0000',
        'Content-Type: text/plain; charset=utf-8',
      ],
    }),
    '',
    'Die Stromrechnung für März ist da.',
    '<b>not bold</b>',
    '>From the archive',
    '',
  ].join('\n');
}

function textMessage(
  from: string,
  subject: string,
  date: string,
  body: string,
  status?: string,
): string {
  return [
    ...headers({
      from,
      subject,
      date,
      extra: status === undefined ? [] : [`X-Mozilla-Status: ${status}`],
    }),
    '',
    body,
    '',
  ].join('\n');
}

const deletedDraft = textMessage(
  'Ada Example <ada@example.com>',
  READER_SUBJECTS.deleted,
  'Thu, 12 Mar 2020 08:00:00 +0000',
  'Draft text.',
  '0009',
);

const sharedMessage = textMessage(
  'Ada Example <ada@example.com>',
  READER_SUBJECTS.shared,
  'Fri, 13 Mar 2020 07:00:00 +0000',
  'Shared text.',
);

const archivedOnly = textMessage(
  'Carol Example <carol@example.com>',
  READER_SUBJECTS.archived,
  'Wed, 01 Jan 2020 12:00:00 +0000',
  'Archived text.',
  '0005',
);

function bulkMessage(number: number): string {
  const id = String(number).padStart(4, '0');
  return simpleMessage({
    from: 'Bulk Sender <bulk@example.com>',
    to: 'bob@example.com',
    subject: `Bulk message ${id}`,
    date: new Date(BULK_START + (number - 1) * MINUTE_MS),
    messageId: `<bulk-${id}@example.com>`,
    body: `Bulk body ${id}.`,
  });
}

const bulkMessages = Array.from({ length: BULK_COUNT }, (_, index) =>
  bulkMessage(index + 1),
);

export const READER_CASES: FixtureTree = new Map([
  [
    'Mail/Local Folders/Inbox',
    mboxFile(
      [htmlShowcase(), plainTextNote(), deletedDraft, sharedMessage].map(entry),
    ),
  ],
  [
    'Mail/Local Folders/Inbox.sbd/Archiv',
    mboxFile([sharedMessage, archivedOnly].map(entry)),
  ],
  ['Mail/Local Folders/Bulk', mboxFile(bulkMessages.map(entry))],
]);
