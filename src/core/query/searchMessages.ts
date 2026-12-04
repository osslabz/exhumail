import type { Database, SqlValue } from '@sqlite.org/sqlite-wasm';
import type { QueryWarning } from './ast';
import {
  compileQuery,
  MESSAGE_ROWS_BY_ID_SQL,
  type CompiledQuery,
  type SearchSort,
  type SqlParam,
} from './compileQuery';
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

export interface HitList {
  readonly ids: Float64Array;
  readonly warnings: QueryWarning[];
}

/** Query, sort, includeDeleted, folderPath and timeZone; paging fields do not count. */
export function hitListKey({
  query,
  sort,
  includeDeleted,
  folderPath,
  timeZone,
}: SearchRequest): string {
  return JSON.stringify([
    query,
    sort,
    includeDeleted,
    folderPath ?? null,
    timeZone,
  ]);
}

function assertValidPage({
  limit,
  offset,
}: Pick<SearchRequest, 'limit' | 'offset'>): void {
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

function reportingTooComplex<T>(search: () => T): T {
  try {
    return search();
  } catch (error) {
    if (!isTooComplex(error)) throw error;
    throw new QueryTooComplexError('The search is too complex', {
      cause: error,
    });
  }
}

export function searchMessages(
  db: Database,
  request: SearchRequest,
): SearchResponse {
  assertValidPage(request);
  return reportingTooComplex(() => runSearch(db, request));
}

export function buildHitList(db: Database, request: SearchRequest): HitList {
  return reportingTooComplex(() => {
    const { compiled, warnings } = compileRequest(request);
    return {
      ids: selectIds(db, compiled.hitIdsSql, compiled.hitIdsParams),
      warnings,
    };
  });
}

/** The rows at `offset` in list order, read by id; throws RangeError for an invalid page like searchMessages. */
export function pageOfHitList(
  db: Database,
  list: HitList,
  offset: number,
  limit: number,
): MessageRow[] {
  assertValidPage({ offset, limit });
  const ids = list.ids.subarray(offset, offset + limit);
  if (ids.length === 0) return [];
  return db
    .selectArrays(MESSAGE_ROWS_BY_ID_SQL, [JSON.stringify(Array.from(ids))])
    .map(toMessageRow);
}

// Fills a typed array as the rows arrive, so no array of one JS number per hit is built.
function selectIds(
  db: Database,
  sql: string,
  params: SqlParam[],
): Float64Array {
  const statement = db.prepare(sql);
  try {
    // bind throws on an empty array.
    if (params.length > 0) statement.bind(params);
    let ids = new Float64Array(1024);
    let count = 0;
    while (statement.step()) {
      if (count === ids.length) {
        const grown = new Float64Array(ids.length * 2);
        grown.set(ids);
        ids = grown;
      }
      ids[count++] = statement.get(0) as number;
    }
    return ids.slice(0, count);
  } finally {
    statement.finalize();
  }
}

function compileRequest(request: SearchRequest): {
  compiled: CompiledQuery;
  warnings: QueryWarning[];
} {
  const parsed = parseQuery(request.query);
  const compiled = compileQuery(parsed.ast, request);
  return { compiled, warnings: [...parsed.warnings, ...compiled.warnings] };
}

function toMessageRow([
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
]: SqlValue[]): MessageRow {
  return {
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
  };
}

function runSearch(db: Database, request: SearchRequest): SearchResponse {
  const { compiled, warnings } = compileRequest(request);
  const rows = db.selectArrays(compiled.sql, compiled.params).map(toMessageRow);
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
