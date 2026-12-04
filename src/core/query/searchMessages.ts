import type { Database } from '@sqlite.org/sqlite-wasm';
import type { QueryWarning } from './ast';
import { compileQuery, type SearchSort } from './compileQuery';
import { QueryTooComplexError } from '../errors';
import {
  SQLITE_ERROR,
  SQLITE_TOOBIG,
  sqlitePrimaryCode,
} from '../sqliteResultCodes';
import { parseQuery } from './parseQuery';

export const MAX_PAGE_SIZE = 500;

export interface SearchRequest {
  query: string;
  sort: SearchSort;
  offset: number;
  limit: number;
  includeDeleted: boolean;
  /** The total is a second query; ask for it on the first page only. */
  withTotal?: boolean;
  /** Limits hits to messages with a location in the folder with exactly this path. */
  folderPath?: string;
  /** IANA zone whose calendar days `before:` and `after:` mean, e.g. `Europe/Berlin`. */
  timeZone: string;
}

export interface MessageRow {
  id: number;
  date: number | null;
  subject: string;
  fromName: string;
  fromEmail: string;
  hasAttachment: boolean;
  isUnread: boolean;
  isFlagged: boolean;
  isDeleted: boolean;
  locationCount: number;
}

export interface SearchResponse {
  rows: MessageRow[];
  /** Present only when the request set `withTotal`. */
  total?: number;
  /** Present only with `total`, and only while deleted messages are hidden: the hits that hides. */
  hiddenDeleted?: number;
  warnings: QueryWarning[];
}

function assertValidPage({ limit, offset }: SearchRequest): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new RangeError(
      `limit must be an integer from 1 to ${MAX_PAGE_SIZE}, got ${limit}`,
    );
  }
  if (!Number.isInteger(offset) || offset < 0) {
    throw new RangeError(
      `offset must be a non-negative integer, got ${offset}`,
    );
  }
}

const TOO_COMPLEX_MESSAGES = [
  'too many terms in compound SELECT',
  'Expression tree is too large',
  'parser stack overflow',
  'too many SQL variables',
  'LIKE or GLOB pattern too complex',
  'string or blob too big',
];

function isTooComplex(error: unknown): boolean {
  const code = sqlitePrimaryCode(error);
  return (
    (code === SQLITE_ERROR || code === SQLITE_TOOBIG) &&
    TOO_COMPLEX_MESSAGES.some((text) => (error as Error).message.includes(text))
  );
}

export function searchMessages(
  db: Database,
  request: SearchRequest,
): SearchResponse {
  assertValidPage(request);
  try {
    return runSearch(db, request);
  } catch (error) {
    if (!isTooComplex(error)) throw error;
    throw new QueryTooComplexError('The search is too complex', {
      cause: error,
    });
  }
}

function runSearch(db: Database, request: SearchRequest): SearchResponse {
  const parsed = parseQuery(request.query);
  const compiled = compileQuery(parsed.ast, request);
  const warnings = [...parsed.warnings, ...compiled.warnings];
  const rows = db
    .selectArrays(compiled.sql, compiled.params)
    .map(
      ([
        id,
        date,
        subject,
        fromName,
        fromEmail,
        hasAttachment,
        isUnread,
        isFlagged,
        isDeleted,
        locationCount,
      ]): MessageRow => ({
        id: id as number,
        date: date as number | null,
        subject: subject as string,
        fromName: fromName as string,
        fromEmail: fromEmail as string,
        hasAttachment: hasAttachment === 1,
        isUnread: isUnread === 1,
        isFlagged: isFlagged === 1,
        isDeleted: isDeleted === 1,
        locationCount: locationCount as number,
      }),
    );
  if (!request.withTotal) return { rows, warnings };
  const count = (sql: string) =>
    // selectValue throws on an empty bind array.
    db.selectValue(
      sql,
      compiled.countParams.length === 0 ? undefined : compiled.countParams,
    ) as number;
  const total = count(compiled.countSql);
  if (compiled.hiddenDeletedCountSql === undefined) {
    return { rows, total, warnings };
  }
  return {
    rows,
    total,
    hiddenDeleted: count(compiled.hiddenDeletedCountSql),
    warnings,
  };
}
