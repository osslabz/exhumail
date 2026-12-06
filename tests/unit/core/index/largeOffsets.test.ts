import type { Database } from '@sqlite.org/sqlite-wasm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { indexArchive } from '../../../../src/core/index/indexer';
import { loadMessageBytes } from '../../../../src/core/message/loadMessageBytes';
import { readMessageLocations } from '../../../../src/core/message/messageLocations';
import { readMessage } from '../../../../src/core/parse/readMessage';
import { corpusMessage, mbox, testDeps } from '../../helpers/corpusMessage';
import { defined } from '../../../shared/defined';
import { openTestDatabase } from '../../helpers/indexTestDb';
import { paddedSource } from '../../helpers/paddedSource';
import { readAll } from '../../helpers/readAll';
import { sha256 } from '../../helpers/sha256';

const FOUR_GIB = 2 ** 32;

function simple(name: string) {
  return corpusMessage({
    from: `${name}@example.com`,
    to: [`to-${name}@example.com`],
    subject: `subject ${name}`,
    body: `body word${name}`,
    messageId: `<${name}@example.com>`,
  });
}

describe('offsets above 4 GiB', () => {
  let db: Database;

  beforeEach(async () => {
    db = await openTestDatabase();
  });

  afterEach(() => {
    db.close();
  });

  it('indexes and loads messages that start past 4 GiB', async () => {
    const tail = mbox(simple('a'), simple('b'));
    const { messages } = await readAll(tail);
    const source = paddedSource(FOUR_GIB, tail);

    const summary = await indexArchive(
      [
        {
          path: 'big.mbox',
          format: 'mbox',
          size: source.size,
          lastModified: 1,
          folderPath: 'big',
          blob: () => Promise.resolve(source),
        },
      ],
      testDeps(db),
    );

    expect(summary.status).toBe('completed');
    expect(db.selectValue(`SELECT size FROM source`)).toBe(
      FOUR_GIB + tail.length,
    );
    expect(
      db.selectArrays(
        `SELECT byte_offset, typeof(byte_offset) FROM message_location ORDER BY byte_offset`,
      ),
    ).toEqual(messages.map(({ offset }) => [FOUR_GIB + offset, 'integer']));
    expect(
      db.selectArrays(`SELECT kind, byte_offset FROM index_issue`),
    ).toEqual([['anomaly:missing-leading-separator', 0]]);
    const messageIds = db.selectValues(
      `SELECT message_id FROM message_location ORDER BY byte_offset`,
    ) as number[];
    const subjects: string[] = [];
    for (const messageId of messageIds) {
      const loaded = await loadMessageBytes(
        defined(
          readMessageLocations(db, messageId),
          `the locations of message ${messageId}`,
        ),
        () => Promise.resolve(source),
        sha256,
      );
      expect(loaded.kind).toBe('loaded');
      if (loaded.kind !== 'loaded') return;
      subjects.push((await readMessage(loaded.bytes)).subject);
    }
    expect(subjects).toEqual(['subject a', 'subject b']);
  }, 30_000);
});
