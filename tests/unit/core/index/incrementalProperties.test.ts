import type { Database } from '@sqlite.org/sqlite-wasm';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { elementAt } from '../../../../src/core/indexedAccess';
import { indexArchive } from '../../../../src/core/index/indexer';
import type { MailboxFile } from '../../../../src/core/index/types';
import {
  corpusMessage,
  mbox,
  memoryMailboxFile,
  testDeps,
} from '../../helpers/corpusMessage';
import { openTestDatabase } from '../../helpers/indexTestDb';

const POOL_SIZE = 8;
const READ = '0000';
const FLAGGED = '0005';

interface Entry {
  pool: number;
  flagged: boolean;
}

interface Mailbox {
  entries: Entry[];
  mtime: number;
}

type Edit =
  | { kind: 'append'; box: number; entry: Entry }
  | { kind: 'delete'; box: number; at: number }
  | { kind: 'reorder'; box: number; by: number }
  | { kind: 'flagChange'; box: number; at: number }
  | { kind: 'rename'; box: number };

const entryArbitrary = fc.record({
  pool: fc.nat(POOL_SIZE - 1),
  flagged: fc.boolean(),
});
const boxArbitrary = fc.nat(3);
const editArbitrary: fc.Arbitrary<Edit> = fc.oneof(
  fc.record({
    kind: fc.constant('append' as const),
    box: boxArbitrary,
    entry: entryArbitrary,
  }),
  fc.record({
    kind: fc.constant('delete' as const),
    box: boxArbitrary,
    at: fc.nat(),
  }),
  fc.record({
    kind: fc.constant('reorder' as const),
    box: boxArbitrary,
    by: fc.nat(),
  }),
  fc.record({
    kind: fc.constant('flagChange' as const),
    box: boxArbitrary,
    at: fc.nat(),
  }),
  fc.record({ kind: fc.constant('rename' as const), box: boxArbitrary }),
);

function poolMessage({ pool, flagged }: Entry): Uint8Array {
  return corpusMessage({
    from: `p${pool}@example.com`,
    to: [`to-p${pool}@example.com`],
    subject: `subject p${pool}`,
    date: `Mon, 01 Jan 2024 00:0${pool}:00 +0000`,
    body: `body wordp${pool}`,
    messageId: `<p${pool}@example.com>`,
    status: flagged ? FLAGGED : READ,
  });
}

function sourcesOf(mailboxes: ReadonlyMap<string, Mailbox>): MailboxFile[] {
  return [...mailboxes].map(([path, { entries, mtime }]) =>
    memoryMailboxFile(path, mbox(...entries.map(poolMessage)), {
      lastModified: mtime,
    }),
  );
}

// Mutates the model: the edited mailbox is the one at index box % size.
function applyEdit(
  mailboxes: Map<string, Mailbox>,
  edit: Edit,
  step: number,
): void {
  const [path, mailbox] = elementAt([...mailboxes], edit.box % mailboxes.size);
  const { entries } = mailbox;
  switch (edit.kind) {
    case 'append':
      entries.push(edit.entry);
      break;
    case 'delete':
      if (entries.length > 0) entries.splice(edit.at % entries.length, 1);
      break;
    case 'reorder':
      if (entries.length > 0) {
        const by = edit.by % entries.length;
        entries.push(...entries.splice(0, by));
      }
      break;
    case 'flagChange':
      if (entries.length > 0) {
        const at = edit.at % entries.length;
        const entry = elementAt(entries, at);
        entries[at] = {
          ...entry,
          flagged: !entry.flagged,
        };
      }
      break;
    case 'rename':
      mailboxes.delete(path);
      mailboxes.set(`renamed-${step}.mbox`, mailbox);
      break;
  }
  mailbox.mtime += 1;
}

function indexSnapshot(db: Database) {
  const sorted = <T>(rows: T[][]) =>
    rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const hitsOf = (table: 'fts' | 'fts_tri', expression: string) =>
    (
      db.selectValues(
        `SELECT m.content_hash FROM ${table} JOIN message m ON m.id = ${table}.rowid WHERE ${table} MATCH ?`,
        [expression],
      ) as string[]
    ).sort();
  const pool = Array.from({ length: POOL_SIZE }, (_, i) => i);
  return {
    messages: sorted(
      db.selectArrays(
        `SELECT content_hash, subject, location_count, is_unread, is_flagged, is_deleted FROM message`,
      ),
    ),
    locations: sorted(
      db.selectArrays(
        `SELECT s.path, l.byte_offset, l.byte_len, l.flags, m.content_hash
         FROM message_location l JOIN source s ON s.id = l.source_id JOIN message m ON m.id = l.message_id`,
      ),
    ),
    fts: pool.map((i) => hitsOf('fts', `wordp${i}`)),
    ftsTrigram: pool.map((i) => hitsOf('fts_tri', `"subject p${i}"`)),
  };
}

describe('incremental indexing properties', () => {
  it('matches a fresh index after any sequence of mailbox edits', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.array(entryArbitrary, { maxLength: 4 }), {
          minLength: 2,
          maxLength: 4,
        }),
        fc.array(editArbitrary, { maxLength: 8 }),
        async (initial, edits) => {
          const mailboxes = new Map<string, Mailbox>(
            initial.map((entries, i) => [
              `box${i}.mbox`,
              { entries: [...entries], mtime: 1 },
            ]),
          );
          const incremental = await openTestDatabase();
          const fresh = await openTestDatabase();
          try {
            await indexArchive(sourcesOf(mailboxes), testDeps(incremental), {
              batchSize: 2,
            });
            for (const [step, edit] of edits.entries()) {
              applyEdit(mailboxes, edit, step);
              await indexArchive(sourcesOf(mailboxes), testDeps(incremental), {
                batchSize: 2,
              });
            }

            await indexArchive(sourcesOf(mailboxes), testDeps(fresh), {
              batchSize: 2,
            });

            expect(indexSnapshot(incremental)).toEqual(indexSnapshot(fresh));
          } finally {
            incremental.close();
            fresh.close();
          }
        },
      ),
      { numRuns: 100, seed: 20261202 },
    );
  }, 60_000);
});
