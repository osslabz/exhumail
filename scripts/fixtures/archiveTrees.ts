import {
  concat,
  mboxFile,
  MORK_HEADER,
  simpleMessage,
  type Eol,
  type MboxEntry,
  type MboxSeparatorDialect,
} from './mbox.ts';
import { MBOX_CASES } from './mboxCases.ts';
import { READER_CASES } from './readerCases.ts';
import {
  CORRUPT_BASES,
  TBB_BASES,
  tbbFile,
  tbiFile,
  type TbbMessage,
} from './tbb.ts';
import type { FixtureTree } from './writeFixtureTree.ts';

const encoder = new TextEncoder();

function text(content: string): Uint8Array {
  return encoder.encode(content);
}

function zeros(length: number): Uint8Array {
  return new Uint8Array(length);
}

function messageDate(index: number): Date {
  return new Date(Date.UTC(2015, 2, 1 + index, 9, 30, 15));
}

function syntheticMessage(index: number): string {
  return simpleMessage({
    from: `sender${index}@example.org`,
    to: 'archive@example.org',
    subject: `Synthetic message ${index}`,
    date: messageDate(index),
    messageId: `<synthetic-${index}@example.org>`,
    body: `Body of synthetic message ${index}.`,
  });
}

function mbox(eol: Eol, ...dialects: MboxSeparatorDialect[]): Uint8Array {
  const entries = dialects.map((dialect, index): MboxEntry => ({
    dialect,
    eol,
    envelopeDate: messageDate(index),
    message: syntheticMessage(index),
  }));
  return mboxFile(entries);
}

function tbb(count: number): Uint8Array {
  const messages = Array.from({ length: count }, (_, index): TbbMessage => ({
    receivedAt: messageDate(index).getTime() / 1000,
    flags: 0,
    message: syntheticMessage(index).replaceAll('\n', '\r\n'),
  }));
  return tbbFile(messages);
}

const thunderbirdProfile: FixtureTree = new Map([
  ['Mail/Local Folders/Inbox', mbox('crlf', 'dash-date', 'dash-date')],
  ['Mail/Local Folders/Inbox.msf', MORK_HEADER],
  ['Mail/Local Folders/Unsent Messages', zeros(0)],
  ['Mail/Local Folders/Unsent Messages.msf', MORK_HEADER],
  ['Mail/Local Folders/Trash', zeros(0)],
  [
    'Mail/Local Folders/Notes',
    text('From the desk of the archivist\nNothing here.\n'),
  ],
  [
    'Mail/Local Folders/msgFilterRules.dat',
    text('version="9"\nlogging="no"\n'),
  ],
  [
    'Mail/Local Folders/filterlog.html',
    text('<html><body>synthetic</body></html>\n'),
  ],
  ['Mail/Local Folders/Inbox.sbd/web.de', mbox('crlf', 'bare', 'bare')],
  ['Mail/Local Folders/Inbox.sbd/web.de.msf', MORK_HEADER],
  ['Mail/Local Folders/Inbox.sbd/Archiv', mbox('lf', 'token')],
  ['Mail/Local Folders/Inbox.sbd/Archiv.msf', MORK_HEADER],
  ['ImapMail/imap.example.org.msf', MORK_HEADER],
  ['ImapMail/imap.example.org/INBOX', mbox('lf', 'bare', 'dash-date', 'bare')],
  ['ImapMail/imap.example.org/INBOX.msf', MORK_HEADER],
  ['ImapMail/imap.example.org/INBOX.v20160713-49736ce7', mbox('crlf', 'bare')],
  ['prefs.js', text('// synthetic\n')],
  ['logins.json', text('{"logins":[]}\n')],
  ['places.sqlite', concat([text('SQLite format 3\0'), zeros(84)])],
  ['cache2/entries/4F1A2B3C', mbox('lf', 'dash-date')],
]);

const theBatMail: FixtureTree = new Map([
  ['info@example.org/Inbox/MESSAGES.tbb', tbb(2)],
  ['info@example.org/Inbox/Kunden/MESSAGES.v20180429-1a2b3c4d.tbb', tbb(1)],
  ['info@example.org/Inbox/Kunden/MESSAGES.v20180429-5e6f7a8b.tbi', tbiFile(1)],
  [
    'info@example.org/Inbox/Kunden/Alt/MESSAGES.v20180429-0badf00d.tbi',
    tbiFile(3),
  ],
  ['catch@example.org/Inbox/0C19C81E.TBB', tbb(1)],
]);

const theBatCases: FixtureTree = new Map([
  ['valid/MESSAGES.v20180429-1a2b3c4d.tbb', TBB_BASES.valid().bytes],
  ['valid/MESSAGES.v20180429-5e6f7a8b.tbi', tbiFile(8)],
  ...(
    [
      'nul-in-message',
      'magic-in-message',
      'record-header-0x40',
      'empty',
    ] as const
  ).map((name): [string, Uint8Array] => [
    `${name}/MESSAGES.tbb`,
    TBB_BASES[name]().bytes,
  ]),
  ...CORRUPT_BASES.map((name): [string, Uint8Array] => [
    `corrupt/${name}/MESSAGES.tbb`,
    TBB_BASES[name]().bytes,
  ]),
]);

const noArchive: FixtureTree = new Map([
  ['readme.txt', text('Nothing to see here.\n')],
  ['data.json', text('{"synthetic":true}\n')],
  ['notes', text('From the desk of Ann\n')],
  ['photo.jpg', concat([Uint8Array.of(0xff, 0xd8, 0xff, 0xe0), zeros(60)])],
  ['empty', zeros(0)],
]);

export const FIXTURE_SETS: Readonly<Record<string, FixtureTree>> = {
  'thunderbird-profile': thunderbirdProfile,
  'thebat-mail': theBatMail,
  'no-archive': noArchive,
  'mbox-cases': MBOX_CASES,
  'thebat-cases': theBatCases,
  'reader-cases': READER_CASES,
};
