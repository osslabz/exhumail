import { describe, expect, it } from 'vitest';
import { indexArchive } from '../../../../src/core/index/indexer';
import {
  corpusMessage,
  mbox,
  memoryMailboxFile,
  testDeps,
} from '../../helpers/corpusMessage';
import { openTestDatabase } from '../../helpers/indexTestDb';

const SMALL_MESSAGES = 500;
const LARGE_MESSAGES = 8_000;
const RUNS = 3;
// Sixteen times the messages: linear work grows about 16x (measured 9 to 18), work over the whole mailbox per message over 100x.
const MAX_LINEAR_GROWTH = 40;

function simple(name: string) {
  return corpusMessage({
    from: `${name}@example.com`,
    to: [`to-${name}@example.com`],
    subject: `subject ${name}`,
    body: `body word${name}`,
    messageId: `<${name}@example.com>`,
  });
}

/** CPU milliseconds to index a mailbox again after one message was appended. */
async function appendReindexCpuMs(messages: number): Promise<number> {
  const db = await openTestDatabase();
  try {
    const names = Array.from({ length: messages }, (_, i) => `m${i}`);
    await indexArchive(
      [memoryMailboxFile('a.mbox', mbox(...names.map(simple)))],
      testDeps(db),
    );
    const grown = memoryMailboxFile(
      'a.mbox',
      mbox(...names.map(simple), simple('new')),
      {
        lastModified: 2,
      },
    );
    const started = process.cpuUsage();
    await indexArchive([grown], testDeps(db));
    const used = process.cpuUsage(started);
    return (used.user + used.system) / 1000;
  } finally {
    db.close();
  }
}

async function bestOf(messages: number): Promise<number> {
  let best = Infinity;
  for (let run = 0; run < RUNS; run++) {
    best = Math.min(best, await appendReindexCpuMs(messages));
  }
  return best;
}

// Runs in the `timing` Vitest project, alone, so other test files cannot distort the clock.
describe('re-indexing a changed mailbox', () => {
  it('reads the unchanged messages in linear time', async () => {
    const small = await bestOf(SMALL_MESSAGES);
    const large = await bestOf(LARGE_MESSAGES);

    expect(large / small).toBeLessThan(MAX_LINEAR_GROWTH);
  }, 120_000);
});
