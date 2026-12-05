import type { Database } from '@sqlite.org/sqlite-wasm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MessageParseError } from '../../../../src/core/errors';
import { indexArchive } from '../../../../src/core/index/indexer';
import { readIndexReport } from '../../../../src/core/index/indexReport';
import { parseMessage } from '../../../../src/core/parse/parseMessage';
import { utf8 } from '../../../../scripts/fixtures/mboxCases';
import {
  corpusMessage,
  mbox,
  memoryMailboxFile,
  testDeps,
} from '../../helpers/corpusMessage';
import { openTestDatabase } from '../../helpers/indexTestDb';
import { queryCorpusMailboxes } from '../../helpers/queryCorpus';

function simple(name: string) {
  return corpusMessage({
    from: `${name}@example.com`,
    to: ['to@example.com'],
    subject: `subject ${name}`,
    body: `body ${name}`,
  });
}

describe('readIndexReport', () => {
  let db: Database;

  beforeEach(async () => {
    db = await openTestDatabase();
  });

  afterEach(() => {
    db.close();
  });

  it('reports every source with its location count', async () => {
    const mailboxes = queryCorpusMailboxes();
    await indexArchive(
      mailboxes.map(({ path, folderPath, bytes }, index) =>
        memoryMailboxFile(path, bytes, {
          folderPath,
          lastModified: 100 + index,
        }),
      ),
      testDeps(db),
    );

    const { mailboxes: sources } = readIndexReport(db);

    expect(
      sources.map(({ path, messages, complete, format, issues }) => ({
        path,
        messages,
        complete,
        format,
        issues,
      })),
    ).toEqual(
      [
        ['ImapMail/imap.example.com/Büro'.normalize('NFD'), 2],
        ['Mail/Local Folders/Inbox', 4],
        ['Mail/Local Folders/Inbox.sbd/Archiv', 3],
      ].map(([path, messages]) => ({
        path,
        messages,
        complete: true,
        format: 'mbox',
        issues: [],
      })),
    );
    expect(sources[1]).toMatchObject({
      folderPath: 'Mail/Local Folders/Inbox',
      lastModified: 100,
      size: mailboxes[0]?.bytes.length,
    });
  });

  it('counts issues per kind', async () => {
    const file = utf8(
      `junk\n${new TextDecoder().decode(mbox(simple('ok'), simple('broken')))}`,
    );
    const deps = testDeps(db, {
      parse: (bytes) =>
        new TextDecoder().decode(bytes).includes('broken')
          ? Promise.reject(new MessageParseError('Could not parse the message'))
          : parseMessage(bytes),
    });

    await indexArchive([memoryMailboxFile('a.mbox', file)], deps);

    expect(readIndexReport(db).mailboxes[0]?.issues).toEqual([
      { kind: 'anomaly:missing-leading-separator', count: 1 },
      { kind: 'parse-error', count: 1 },
    ]);
  });

  it('marks a failed source incomplete', async () => {
    await indexArchive(
      [
        {
          ...memoryMailboxFile('Inbox', utf8('x')),
          blob: () => Promise.reject(new DOMException('gone', 'NotFoundError')),
        },
      ],
      testDeps(db),
    );

    expect(readIndexReport(db).mailboxes).toEqual([
      expect.objectContaining({
        path: 'Inbox',
        format: 'mbox',
        complete: false,
        messages: 0,
        issues: [{ kind: 'read-error', count: 1 }],
      }),
    ]);
  });
});
