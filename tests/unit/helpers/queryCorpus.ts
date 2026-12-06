import type { Database } from '@sqlite.org/sqlite-wasm';
import { indexArchive } from '../../../src/core/index/indexer';
import type { MessageRow } from '../../../src/core/query/searchMessages';
import {
  SEPARATORS,
  rawMboxFile,
  type RawMboxEntry,
} from '../../../scripts/fixtures/mboxCases';
import {
  corpusMessage,
  memoryMailboxFile,
  testDeps,
  type CorpusMessageSpec,
} from './corpusMessage';
import { defined } from '../../shared/defined';
import { openTestDatabase } from './indexTestDb';

interface CorpusMailbox {
  path: string;
  folderPath: string;
  bytes: Uint8Array<ArrayBuffer>;
}

function pdf(filename: string): CorpusMessageSpec['attachment'] {
  return { filename, mime: 'application/pdf', base64: 'JVBERi0xLjQK' };
}

const MESSAGES: Record<string, CorpusMessageSpec> = {
  M1: {
    subject: 'Stromrechnung März',
    from: 'Jürgen Müller <juergen@example.com>',
    to: ['bob@example.com'],
    date: 'Fri, 15 Mar 2019 08:00:00 +0000',
    body: 'Die Rechnung für März ist da.',
  },
  M2: {
    subject: 'Quarterly report',
    from: 'Alice Example <alice@example.com>',
    to: ['bob@example.com'],
    cc: ['carol@example.com'],
    date: 'Fri, 10 Jan 2020 10:00:00 +0000',
    body: 'The quarterly numbers are attached.',
    attachment: pdf('report.pdf'),
  },
  M3: {
    subject: 'Meeting tomorrow',
    from: 'Alice Example <alice@example.com>',
    to: ['dave@example.com'],
    date: 'Fri, 10 Jan 2020 23:59:59 +0000',
    body: 'Agenda: budget',
  },
  M4: {
    subject: 'Termin am Montag',
    from: 'Eve <eve@example.com>',
    to: ['bob@example.com'],
    date: 'Tue, 01 Jun 2021 12:00:00 +0000',
    body: 'Bitte bestätigen',
  },
  M5: {
    subject: 'Urgent invoice',
    from: 'billing@example.com',
    to: ['bob@example.com'],
    date: 'Sat, 29 Feb 2020 12:00:00 +0000',
    body: 'Invoice INV-7 is due.',
    attachment: pdf('invoice.pdf'),
  },
  M6: {
    subject: 'Undated note',
    from: 'Alice Example <alice@example.com>',
    to: ['bob@example.com'],
    body: 'rechnungsadresse geändert',
  },
  M7: {
    subject: 'Rechnungen 2018',
    from: 'Frank <frank@example.com>',
    to: ['bob@example.com'],
    date: 'Mon, 31 Dec 2018 23:59:59 +0000',
    body: 'invoice archive',
  },
  M8: {
    subject: 'Report draft',
    from: 'Alice Example <alice@example.com>',
    to: ['Bob Builder <bob@example.com>'],
    date: 'Sat, 11 Jan 2020 00:00:00 +0000',
    body: 'quarterly draft',
  },
};

/** The status is bookkeeping the content hash ignores, so one message can sit in two folders. */
function inMailbox(key: string, status?: string): RawMboxEntry {
  const spec = defined(MESSAGES[key], `a corpus message named ${key}`);
  return {
    // An undated message needs a separator without a date to stay undated.
    separator:
      spec.date === undefined ? SEPARATORS.tokenNoYear : SEPARATORS.dash,
    message: corpusMessage({
      ...spec,
      messageId: `<${key.toLowerCase()}@example.com>`,
      status,
      eol: 'crlf',
    }),
    eol: 'crlf',
  };
}

function mailbox(
  path: string,
  folderPath: string,
  entries: RawMboxEntry[],
): CorpusMailbox {
  return { path, folderPath, bytes: new Uint8Array(rawMboxFile(entries)) };
}

export function queryCorpusMailboxes(): CorpusMailbox[] {
  const büro = 'ImapMail/imap.example.com/Büro'.normalize('NFD');
  return [
    mailbox('Mail/Local Folders/Inbox', 'Mail/Local Folders/Inbox', [
      inMailbox('M1', '0001'),
      inMailbox('M2', '0000'),
      inMailbox('M4', '0009'),
      inMailbox('M8', '0000'),
    ]),
    mailbox(
      'Mail/Local Folders/Inbox.sbd/Archiv',
      'Mail/Local Folders/Inbox/Archiv',
      [
        inMailbox('M2', '0001'),
        inMailbox('M3', '0005'),
        inMailbox('M7', '0001'),
      ],
    ),
    mailbox(büro, büro, [inMailbox('M5'), inMailbox('M6', '0000')]),
  ];
}

export async function buildQueryCorpus(): Promise<Database> {
  const db = await openTestDatabase();
  const sources = queryCorpusMailboxes().map(({ path, folderPath, bytes }) =>
    memoryMailboxFile(path, bytes, { folderPath }),
  );
  await indexArchive(sources, testDeps(db));
  return db;
}

const KEY_BY_SUBJECT = new Map(
  Object.entries(MESSAGES).map(([key, { subject }]) => [subject, key]),
);

export function subjectKeys(rows: MessageRow[]): string[] {
  return rows.map(({ subject }) => KEY_BY_SUBJECT.get(subject) ?? subject);
}
