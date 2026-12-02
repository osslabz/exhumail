import { describe, expect, it } from 'vitest';
import {
  SQLITE_FULL,
  sqlitePrimaryCode,
} from '../../../src/core/sqliteResultCodes';

const sqliteError = (resultCode?: number) =>
  Object.assign(new Error('x'), { name: 'SQLite3Error', resultCode });

describe('sqlitePrimaryCode', () => {
  it('reads the primary code of an extended SQLite error', () => {
    expect(sqlitePrimaryCode(sqliteError(SQLITE_FULL))).toBe(SQLITE_FULL);
    expect(sqlitePrimaryCode(sqliteError(SQLITE_FULL | (1 << 8)))).toBe(
      SQLITE_FULL,
    );
  });

  it('ignores errors that are not from SQLite', () => {
    expect(sqlitePrimaryCode(new Error('x'))).toBeUndefined();
    expect(sqlitePrimaryCode(sqliteError())).toBeUndefined();
    expect(sqlitePrimaryCode('SQLite3Error')).toBeUndefined();
  });
});
