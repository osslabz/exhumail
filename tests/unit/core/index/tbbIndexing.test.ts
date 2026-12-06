import { join } from 'node:path';
import type { Database } from '@sqlite.org/sqlite-wasm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectArchive } from '../../../../src/core/archive/detectArchive';
import { elementAt } from '../../../../src/core/indexedAccess';
import { indexArchive } from '../../../../src/core/index/indexer';
import { collectMailboxFiles } from '../../../../src/core/index/mailboxFiles';
import type { MailboxFile } from '../../../../src/core/index/types';
import { contentHash } from '../../../../src/core/parse/contentHash';
import { TBB_BASES } from '../../../../scripts/fixtures/tbb';
import { testDeps } from '../../helpers/corpusMessage';
import { defined } from '../../../shared/defined';
import { openTestDatabase } from '../../helpers/indexTestDb';
import { nodeSourceTree } from '../../helpers/nodeSourceTree';
import { toBlob } from '../../helpers/readAll';
import { sha256 } from '../../helpers/sha256';

const CASES_DIR = join(
  import.meta.dirname,
  '../../../../fixtures/thebat-cases',
);
const VALID = 'valid/MESSAGES.v20180429-1a2b3c4d.tbb';
const BAD_FILE_HEADER = 'corrupt/bad-file-header-length/MESSAGES.tbb';

const EXPECTED_LOCATIONS: Readonly<Record<string, number>> = {
  [VALID]: 8,
  'nul-in-message/MESSAGES.tbb': 2,
  'magic-in-message/MESSAGES.tbb': 3,
  'record-header-0x40/MESSAGES.tbb': 3,
  'empty/MESSAGES.tbb': 0,
  'corrupt/bad-record-magic/MESSAGES.tbb': 3,
  'corrupt/length-overruns-file/MESSAGES.tbb': 3,
  'corrupt/truncated-tail/MESSAGES.tbb': 2,
  'corrupt/truncated-record-header/MESSAGES.tbb': 2,
  'corrupt/garbage-between-records/MESSAGES.tbb': 3,
  'corrupt/record-header-too-short/MESSAGES.tbb': 2,
  [BAD_FILE_HEADER]: 3,
  'corrupt/fake-magic-after-bad-magic/MESSAGES.tbb': 3,
};

describe('indexing The Bat! message bases', () => {
  let db: Database;
  let detectedPaths: string[];

  const sourceId = (path: string) =>
    db.selectValue('SELECT id FROM source WHERE path = ?', [path]) as number;
  const messageBySubject = (subject: string) =>
    defined(
      db.selectObject(
        'SELECT id, is_unread, is_flagged, is_deleted, date FROM message WHERE subject = ?',
        [subject],
      ),
      `a message with subject ${subject}`,
    );

  beforeAll(async () => {
    db = await openTestDatabase();
    const tree = await nodeSourceTree(CASES_DIR);
    const { scan } = await detectArchive(tree);
    const { mailboxes: sources, walk } = await collectMailboxFiles(
      tree,
      scan.mailboxes,
      scan.unreadablePaths,
      scan.unlistedPaths,
    );
    detectedPaths = sources.map(({ path }) => path);
    // Sniffing needs all six magic bytes, so the damaged file header is not detected.
    const damaged = TBB_BASES['bad-file-header-length']().bytes;
    const undetected: MailboxFile = {
      path: BAD_FILE_HEADER,
      format: 'tbb',
      size: damaged.length,
      lastModified: 1,
      folderPath: 'corrupt/bad-file-header-length',
      blob: () => Promise.resolve(toBlob(damaged)),
    };
    await indexArchive([...sources, undetected], testDeps(db), { walk });
  });

  afterAll(() => {
    db.close();
  });

  it('detects every base except the one with a damaged file header', () => {
    expect(detectedPaths).toHaveLength(12);
    expect(detectedPaths).not.toContain(BAD_FILE_HEADER);
  });

  it('indexes every tbb source with its recovered records', () => {
    const rows = db.selectObjects(
      `SELECT s.path, s.format, s.indexed_complete AS complete, count(l.id) AS locations
       FROM source s LEFT JOIN message_location l ON l.source_id = s.id GROUP BY s.id`,
    );
    expect(Object.fromEntries(rows.map((r) => [r.path, r.locations]))).toEqual(
      EXPECTED_LOCATIONS,
    );
    for (const row of rows) {
      expect(row, `${row.path as string}`).toMatchObject({
        format: 'tbb',
        complete: 1,
      });
    }
  });

  it('names the folder after the directory', () => {
    expect(
      db.selectValue('SELECT folder_path FROM source WHERE path = ?', [VALID]),
    ).toBe('valid');
  });

  it('stores locations at the message bytes', () => {
    const rows = db.selectObjects(
      `SELECT byte_offset, byte_len FROM message_location WHERE source_id = ? ORDER BY byte_offset`,
      [sourceId(VALID)],
    );
    expect(rows).toEqual(
      TBB_BASES.valid().records.map(({ messageOffset, messageLength }) => ({
        byte_offset: messageOffset,
        byte_len: messageLength,
      })),
    );
  });

  it('maps the record status to the message flags', () => {
    expect(messageBySubject('Bat unread').is_unread).toBe(1);
    expect(messageBySubject('Bat answered').is_unread).toBe(0);
    expect(messageBySubject('Bat flagged').is_flagged).toBe(1);
    expect(messageBySubject('Bat deleted').is_deleted).toBe(1);
    expect(messageBySubject('Bat forwarded').is_deleted).toBe(0);
  });

  it('decodes raw 8-bit headers through the shared parse path', () => {
    const message = messageBySubject('Grüße € “Zitat”');
    expect(
      db.selectValue(
        `SELECT name FROM address WHERE message_id = ? AND role = 'from'`,
        [message.id as number],
      ),
    ).toBe('Jürgen Müller');
  });

  it('hashes tbb bytes without From unescaping', async () => {
    const { bytes, records } = TBB_BASES.valid();
    const { messageOffset, messageLength } = elementAt(records, 7);
    const hash = await contentHash(
      bytes.slice(messageOffset, messageOffset + messageLength),
      sha256,
    );
    expect(
      db.selectValue('SELECT count(*) FROM message WHERE content_hash = ?', [
        hash,
      ]),
    ).toBe(1);
  });

  it('falls back to the record time without a Date header', () => {
    expect(messageBySubject('magic inside').date).toBe(1000000300);
    expect(messageBySubject('Bat answered').date).toBe(1502702625);
  });

  it('stores a message held by several bases once, with each location', () => {
    const BASES_STARTING_WITH_RECORD_0 = 10;
    expect(
      db.selectObjects(
        `SELECT count(*) AS rows, max(location_count) AS locations FROM message WHERE subject = 'Record 0'`,
      ),
    ).toEqual([{ rows: 1, locations: BASES_STARTING_WITH_RECORD_0 }]);
    expect(
      db.selectValue(
        `SELECT count(DISTINCT l.source_id) FROM message_location l
         JOIN message m ON m.id = l.message_id WHERE m.subject = 'Record 0'`,
      ),
    ).toBe(BASES_STARTING_WITH_RECORD_0);
  });

  it('reports the anomalies of a corrupt base', () => {
    const { records } = TBB_BASES['bad-record-magic']();
    expect(
      db.selectObjects(
        'SELECT kind, byte_offset FROM index_issue WHERE source_id = ?',
        [sourceId('corrupt/bad-record-magic/MESSAGES.tbb')],
      ),
    ).toEqual([
      {
        kind: 'anomaly:bad-record-magic',
        byte_offset: elementAt(records, 1).offset,
      },
    ]);
  });
});
