import type { Database } from '@sqlite.org/sqlite-wasm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MessageParseError } from '../../../../src/core/errors';
import { indexArchive } from '../../../../src/core/index/indexer';
import type { IndexSource } from '../../../../src/core/index/types';
import { parseMessage } from '../../../../src/core/parse/parseMessage';
import type { MailboxReader } from '../../../../src/core/readers/types';
import type { ByteSource } from '../../../../src/core/source/sourceTree';
import {
  corpusMessage,
  mbox,
  memorySource,
  testDeps,
} from '../../helpers/corpusMessage';
import { openTestDatabase } from '../../helpers/indexTestDb';

function simple(subject: string) {
  return corpusMessage({
    from: 'sender@example.com',
    to: ['rcpt@example.com'],
    subject,
    body: `Body of ${subject}`,
    messageId: `<${subject}@example.com>`,
  });
}

/** Rejects the arrayBuffer() call with the given 1-based number, counted over all slices. */
function failingOnRead(bytes: Uint8Array, failingCall: number): IndexSource {
  let calls = 0;
  const wrap = (start: number, end: number): ByteSource => ({
    size: end - start,
    slice: (from = 0, to = end - start) =>
      wrap(start + from, Math.min(start + to, end)),
    arrayBuffer: () => {
      calls += 1;
      return calls === failingCall
        ? Promise.reject(new DOMException('changed', 'NotReadableError'))
        : Promise.resolve(bytes.slice(start, end).buffer);
    },
  });
  return {
    ...memorySource('a.mbox', bytes),
    blob: () => Promise.resolve(wrap(0, bytes.length)),
  };
}

describe('indexArchive failures', () => {
  let db: Database;

  beforeEach(async () => {
    db = await openTestDatabase();
  });

  afterEach(() => {
    db.close();
  });

  const count = (table: string) =>
    db.selectValue(`SELECT count(*) FROM ${table}`);

  it('counts a parse failure and keeps the message', async () => {
    const deps = testDeps(db, {
      parse: (bytes) =>
        new TextDecoder().decode(bytes).includes('broken')
          ? Promise.reject(new MessageParseError('Could not parse the message'))
          : parseMessage(bytes),
    });
    const file = mbox(simple('one'), simple('broken'), simple('three'));

    const summary = await indexArchive([memorySource('a.mbox', file)], deps);

    expect(summary.status).toBe('completed');
    expect(summary.sources[0]).toMatchObject({ messages: 3, parseErrors: 1 });
    expect(count('message')).toBe(3);
    expect(
      db.selectValue(`SELECT count(*) FROM message WHERE subject = ''`),
    ).toBe(1);
    const brokenOffset = db.selectValue(
      `SELECT l.byte_offset FROM message_location l JOIN message m ON m.id = l.message_id WHERE m.subject = ''`,
    );
    expect(brokenOffset).toBeGreaterThan(0);
    expect(
      db.selectObjects(`SELECT kind, byte_offset FROM index_issue`),
    ).toEqual([{ kind: 'parse-error', byte_offset: brokenOffset }]);
  });

  it('fails a source that cannot be opened, alone', async () => {
    const unopenable: IndexSource = {
      ...memorySource('a.mbox', simple('x')),
      blob: () => Promise.reject(new DOMException('gone', 'NotFoundError')),
    };

    const summary = await indexArchive(
      [unopenable, memorySource('b.mbox', mbox(simple('one')))],
      testDeps(db),
    );

    expect(summary.status).toBe('completed');
    expect(summary.sources).toMatchObject([
      { outcome: 'failed', readError: 'NotFoundError: gone' },
      { outcome: 'indexed', messages: 1 },
    ]);
    expect(db.selectObjects(`SELECT kind FROM index_issue`)).toEqual([
      { kind: 'read-error' },
    ]);
    expect(
      db.selectValue(`SELECT indexed_complete FROM source WHERE path='a.mbox'`),
    ).toBe(0);
  });

  it('a read failure mid-file keeps committed batches and retries next run', async () => {
    const file = mbox(...['a', 'b', 'c', 'd', 'e', 'f'].map((n) => simple(n)));
    const options = { chunkSize: 64, batchSize: 1 };
    const clean = await openTestDatabase();
    await indexArchive(
      [memorySource('a.mbox', file)],
      testDeps(clean),
      options,
    );
    const expected = {
      messages: clean.selectValue(`SELECT count(*) FROM message`) as number,
      locations: clean.selectValue(
        `SELECT count(*) FROM message_location`,
      ) as number,
    };
    clean.close();

    const first = await indexArchive(
      [failingOnRead(file, 10)],
      testDeps(db),
      options,
    );

    expect(first.sources[0]).toMatchObject({
      outcome: 'failed',
      readError: 'NotReadableError: changed',
    });
    expect(count('message')).toBeGreaterThan(0);
    expect(count('message')).toBeLessThan(expected.messages);
    expect(db.selectValue(`SELECT indexed_complete FROM source`)).toBe(0);

    const second = await indexArchive(
      [memorySource('a.mbox', file)],
      testDeps(db),
      options,
    );

    expect(second.sources[0].outcome).toBe('indexed');
    expect(count('message')).toBe(expected.messages);
    expect(count('message_location')).toBe(expected.locations);
    expect(count('index_issue')).toBe(0);
  });

  it('passes the chunk size to the reader', async () => {
    let seen: number | undefined;
    const spying: MailboxReader = {
      format: 'mbox',
      read(_blob, options) {
        seen = options?.chunkSize;
        return (async function* () {})();
      },
    };

    await indexArchive(
      [memorySource('a.mbox', mbox(simple('x')))],
      testDeps(db, { readers: { mbox: spying } }),
      { chunkSize: 64 },
    );

    expect(seen).toBe(64);
  });

  it('cancels between batches and finishes on the next run', async () => {
    const sources = [
      mbox(...['a', 'b', 'c', 'd'].map((n) => simple(n))),
      mbox(simple('later')),
    ].map((file, i) => memorySource(`${i}.mbox`, file));
    const controller = new AbortController();

    const summary = await indexArchive(sources, testDeps(db), {
      batchSize: 2,
      signal: controller.signal,
      onProgress: ({ total }) => {
        if (total.messages === 2) controller.abort();
      },
    });

    expect(summary.status).toBe('cancelled');
    expect(summary.sources).toMatchObject([{ outcome: 'cancelled' }]);
    expect(count('message')).toBe(2);
    expect(db.selectValue(`SELECT indexed_complete FROM source`)).toBe(0);
    expect(count('source')).toBe(1);

    const second = await indexArchive(sources, testDeps(db), { batchSize: 2 });

    expect(second.status).toBe('completed');
    expect(count('message')).toBe(5);
    expect(count('message_location')).toBe(5);
    expect(
      db.selectValue(`SELECT count(*) FROM source WHERE indexed_complete = 1`),
    ).toBe(2);
  });

  it('changes nothing with an already aborted signal', async () => {
    const controller = new AbortController();
    controller.abort();

    const summary = await indexArchive(
      [memorySource('a.mbox', mbox(simple('x')))],
      testDeps(db),
      { signal: controller.signal },
    );

    expect(summary.status).toBe('cancelled');
    expect(summary.sources).toEqual([]);
    expect(count('source')).toBe(0);
    expect(count('message')).toBe(0);
  });
});
