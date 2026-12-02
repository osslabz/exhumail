// Result codes (sqlite.org/rescode.html); the low byte of an extended code is its primary code.
export const SQLITE_ERROR = 1;
export const SQLITE_NOMEM = 7;
export const SQLITE_IOERR = 10;
export const SQLITE_FULL = 13;
export const SQLITE_TOOBIG = 18;

const PRIMARY_CODE_MASK = 0xff;

/** The primary result code of an error named `SQLite3Error` with a numeric `resultCode`, else undefined. */
export function sqlitePrimaryCode(error: unknown): number | undefined {
  if (!(error instanceof Error) || error.name !== 'SQLite3Error') {
    return undefined;
  }
  const { resultCode } = error as Error & { resultCode?: unknown };
  return typeof resultCode === 'number'
    ? resultCode & PRIMARY_CODE_MASK
    : undefined;
}
