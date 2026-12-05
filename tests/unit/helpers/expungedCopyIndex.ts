import type { Database } from '@sqlite.org/sqlite-wasm';
import { indexArchive } from '../../../src/core/index/indexer';
import {
  corpusMessage,
  mbox,
  memoryMailboxFile,
  testDeps,
  type CorpusMessageSpec,
} from './corpusMessage';
import { openTestDatabase } from './indexTestDb';

type CopySpec = Pick<
  CorpusMessageSpec,
  'subject' | 'body' | 'date' | 'messageId'
>;

const MOVED: CopySpec = {
  subject: 'Moved',
  body: 'moved',
  date: 'Fri, 10 Jan 2020 10:00:00 +0000',
  messageId: '<moved@example.com>',
};

const GONE: CopySpec = {
  subject: 'Gone',
  body: 'gone',
  date: 'Thu, 9 Jan 2020 10:00:00 +0000',
  messageId: '<gone@example.com>',
};

function copy(spec: CopySpec, status: string): Uint8Array {
  return corpusMessage({
    from: 'a@example.com',
    to: ['b@example.com'],
    ...spec,
    status,
  });
}

/** Moved lives in Inbox with an expunged, read and flagged copy in Old; Gone is expunged in Old and Trash. */
export async function buildExpungedCopyIndex(): Promise<Database> {
  const db = await openTestDatabase();
  await indexArchive(
    [
      memoryMailboxFile('Inbox', mbox(copy(MOVED, '0000'))),
      memoryMailboxFile('Old', mbox(copy(MOVED, '000D'), copy(GONE, '0009'))),
      memoryMailboxFile('Trash', mbox(copy(GONE, '0009'))),
    ],
    testDeps(db),
  );
  return db;
}
