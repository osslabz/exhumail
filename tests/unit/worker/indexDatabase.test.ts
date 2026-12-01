import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { beforeAll, describe, expect, it } from 'vitest';
import { initSqliteModule } from '../../../src/core/search/sqliteModule';
import {
  indexDatabaseFileName,
  openIndexDatabase,
} from '../../../src/worker/indexDatabase';

const silent = () => undefined;

describe('indexDatabaseFileName', () => {
  it('names the database file after the archive id', () => {
    expect(indexDatabaseFileName('thunderbird-profile')).toBe(
      '/exhumail-thunderbird-profile.sqlite3',
    );
  });

  it.each(['', '../x', 'A', 'a/b', 'a--b', '-a', 'a-'])(
    'rejects %j, which is not a slug',
    (archiveId) => {
      expect(() => indexDatabaseFileName(archiveId)).toThrow(RangeError);
    },
  );
});

describe('openIndexDatabase', () => {
  let sqlite3: Sqlite3Static;

  beforeAll(async () => {
    sqlite3 = await initSqliteModule({ print: silent, printErr: silent });
  });

  it('opens memory storage as an in-memory database', async () => {
    const opened = await openIndexDatabase(
      sqlite3,
      { status: { mode: 'memory', reason: 'x' } },
      'archive',
    );

    expect(opened.kind).toBe('opened');
    if (opened.kind !== 'opened') return;
    expect(opened.storage).toBe('memory');
    expect(opened.db.selectValue('SELECT 40 + 2')).toBe(42);
    expect(opened.db.selectValue('PRAGMA temp_store')).toBe(2);
    expect(opened.db.selectValue('PRAGMA synchronous')).toBe(1);
    opened.db.close();
  });

  it('has no existing index to open in memory storage', async () => {
    await expect(
      openIndexDatabase(
        sqlite3,
        { status: { mode: 'memory', reason: 'x' } },
        'archive',
        { existingOnly: true },
      ),
    ).resolves.toEqual({ kind: 'missing' });
  });

  it('reports a locked pool without opening a database', async () => {
    const reason = 'NoModificationAllowedError: held';
    await expect(
      openIndexDatabase(
        sqlite3,
        { status: { mode: 'locked', reason } },
        'archive',
      ),
    ).resolves.toEqual({ kind: 'locked', reason });
  });

  it('rejects an id that is not a slug before opening anything', async () => {
    await expect(
      openIndexDatabase(
        sqlite3,
        { status: { mode: 'memory', reason: 'x' } },
        '../x',
      ),
    ).rejects.toThrow(RangeError);
  });
});
