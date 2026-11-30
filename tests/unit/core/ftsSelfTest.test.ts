import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { ExhumailError } from '../../../src/core/errors';
import { runFtsSelfTest } from '../../../src/core/search/ftsSelfTest';

describe('runFtsSelfTest', () => {
  let sqlite3: Sqlite3Static;
  let db: InstanceType<Sqlite3Static['oo1']['DB']>;
  const output = vi.fn();

  beforeAll(async () => {
    // The typings declare no arguments, but init forwards these Emscripten hooks.
    const init = sqlite3InitModule as (hooks: {
      print: typeof output;
      printErr: typeof output;
    }) => Promise<Sqlite3Static>;
    sqlite3 = await init({ print: output, printErr: output });
  });

  beforeEach(() => {
    db = new sqlite3.oo1.DB(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('unicode61 with remove_diacritics finds "Müller" when querying "muller"', () => {
    expect(runFtsSelfTest(db, sqlite3.version.libVersion).unicode61).toBe(true);
  });

  it('trigram finds "Stromrechnung" when querying "rechnung"', () => {
    expect(runFtsSelfTest(db, sqlite3.version.libVersion).trigram).toBe(true);
  });

  it('bm25 ranks the row with more matches first', () => {
    expect(runFtsSelfTest(db, sqlite3.version.libVersion).bm25Ordered).toBe(
      true,
    );
  });

  it('contentless_delete=1 table accepts DELETE', () => {
    expect(
      runFtsSelfTest(db, sqlite3.version.libVersion).contentlessDelete,
    ).toBe(true);
  });

  it('reports the version it was given', () => {
    expect(runFtsSelfTest(db, sqlite3.version.libVersion).sqliteVersion).toBe(
      sqlite3.version.libVersion,
    );
    expect(runFtsSelfTest(db, 'x.y.z').sqliteVersion).toBe('x.y.z');
  });

  it('leaves no exhumail_selftest tables behind', () => {
    runFtsSelfTest(db, sqlite3.version.libVersion);
    const count = db.selectValue(
      "SELECT count(*) FROM (SELECT name FROM sqlite_master UNION ALL SELECT name FROM sqlite_temp_master) WHERE name LIKE 'exhumail_selftest%'",
    );
    expect(count).toBe(0);
  });

  it('throws ExhumailError when the database is unusable', () => {
    db.close();
    let thrown: unknown;
    try {
      runFtsSelfTest(db, sqlite3.version.libVersion);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(ExhumailError);
    expect((thrown as ExhumailError).cause).toBeInstanceOf(Error);
    db = new sqlite3.oo1.DB(':memory:');
  });

  it('prints nothing during init or checks', () => {
    expect(output).not.toHaveBeenCalled();
  });
});
