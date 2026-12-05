import type { Database } from '@sqlite.org/sqlite-wasm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { elementAt } from '../../../../src/core/indexedAccess';
import { indexArchive } from '../../../../src/core/index/indexer';
import { IndexStore } from '../../../../src/core/index/indexStore';
import {
  corpusMessage,
  mbox,
  memoryMailboxFile,
  testDeps,
} from '../../helpers/corpusMessage';
import { openTestDatabase } from '../../helpers/indexTestDb';
import { readAll } from '../../helpers/readAll';

function simple(name: string) {
  return corpusMessage({
    from: `${name}@example.com`,
    to: [`to-${name}@example.com`],
    subject: `subject ${name}`,
    body: `body word${name}`,
    messageId: `<${name}@example.com>`,
  });
}

describe('IndexStore.listSources', () => {
  let db: Database;

  beforeEach(async () => {
    db = await openTestDatabase();
  });

  afterEach(() => {
    db.close();
  });

  const listSources = () => {
    const store = new IndexStore(db);
    try {
      return store.listSources();
    } finally {
      store.close();
    }
  };

  it('reports where the last stored message of an unfinished source ends', async () => {
    const file = mbox(simple('a'), simple('b'), simple('c'));
    const { messages } = await readAll(file);
    const controller = new AbortController();
    await indexArchive([memoryMailboxFile('a.mbox', file)], testDeps(db), {
      batchSize: 2,
      signal: controller.signal,
      onProgress: ({ total }) => {
        if (total.messages === 2) controller.abort();
      },
    });
    const second = elementAt(messages, 1);

    expect(listSources()).toMatchObject([
      {
        indexedComplete: false,
        locations: 2,
        coveredBytes: second.offset + second.length,
      },
    ]);
  });

  it('reports no covered bytes for a complete source', async () => {
    await indexArchive(
      [memoryMailboxFile('a.mbox', mbox(simple('a'), simple('b')))],
      testDeps(db),
    );

    expect(listSources()).toMatchObject([
      { indexedComplete: true, locations: 2, coveredBytes: 0 },
    ]);
  });
});
