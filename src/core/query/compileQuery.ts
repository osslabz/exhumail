import { foldCase } from '../foldCase';
import {
  bigramCjkRuns,
  fitsTrigramPhrase,
  textSearchOf,
  trigramFindsSubstring,
  type TextSearch,
} from '../ftsText';
import { memberLocationCondition } from '../index/locationFlags';
import { elementAt } from '../indexedAccess';
import type { Atom, QueryAst, QueryWarning, SubstringField, Term } from './ast';
import { startOfLocalDay } from './localDay';
import { printQuery } from './printQuery';

export type SearchSort =
  | 'relevance'
  | 'newest'
  | 'oldest'
  | 'sender-ascending'
  | 'sender-descending'
  | 'subject-ascending'
  | 'subject-descending';
export type SqlParam = string | number;

export interface CompileOptions {
  sort: SearchSort;
  includeDeleted: boolean;
  limit: number;
  offset: number;
  /** Exact `source.folder_path`, as the folder tree reports it. */
  folderPath?: string;
  /** IANA zone whose calendar days `before:` and `after:` mean, e.g. `Europe/Berlin`. */
  timeZone: string;
}

export interface CompiledQuery {
  sql: string;
  params: SqlParam[];
  /** The ids of every hit in list order, without LIMIT and OFFSET; binds `hitIdsParams`. */
  hitIdsSql: string;
  hitIdsParams: SqlParam[];
  countSql: string;
  countParams: SqlParam[];
  /** Counts the same hits among the deleted messages; undefined when deleted messages are shown. */
  hiddenDeletedCountSql: string | undefined;
  /** One `unsearchable-term` per text term that cannot be searched; the token is that term printed alone. */
  warnings: QueryWarning[];
}

interface Fragment {
  sql: string;
  params: SqlParam[];
}

type TextAtom = Extract<Atom, { kind: 'text' }>;
type SubstringAtom = Extract<Atom, { kind: 'substring' }>;
type AddressField = Exclude<SubstringField, 'folder'>;
type DateAtom = Extract<Atom, { kind: 'date' }>;

interface CompiledTerm {
  negated: boolean;
  leaf: Fragment;
}

const ALL_MESSAGES = 'SELECT id FROM message';
const MESSAGE_ROW_COLUMNS = `m.id, m.date, m.subject, m.from_name, m.from_email, m.has_attachment,
  m.is_unread, m.is_flagged, m.is_deleted, m.location_count`;
/** The rows of the ids in a JSON array, in array order, with the columns of `CompiledQuery.sql`. */
export const MESSAGE_ROWS_BY_ID_SQL = `SELECT ${MESSAGE_ROW_COLUMNS}
FROM json_each(?) AS page JOIN message m ON m.id = page.value
ORDER BY page.key`;
// SQLite sorts NULL last under DESC, so undated messages follow the dated ones.
const NEWEST_FIRST = 'm.date DESC, m.id DESC';
// NULLS LAST keeps undated messages last and still lets SQLite walk the message_date index.
const OLDEST_FIRST = 'm.date ASC NULLS LAST, m.id ASC';
// Blank sort keys are NULL; like the date orders, these keep them last and still walk their index.
const SENDER_ASCENDING = 'm.sender_sort ASC NULLS LAST, m.id ASC';
const SENDER_DESCENDING = 'm.sender_sort DESC, m.id DESC';
const SUBJECT_ASCENDING = 'm.subject_sort ASC NULLS LAST, m.id ASC';
const SUBJECT_DESCENDING = 'm.subject_sort DESC, m.id DESC';
const LISTING_ORDERS: Record<Exclude<SearchSort, 'relevance'>, string> = {
  newest: NEWEST_FIRST,
  oldest: OLDEST_FIRST,
  'sender-ascending': SENDER_ASCENDING,
  'sender-descending': SENDER_DESCENDING,
  'subject-ascending': SUBJECT_ASCENDING,
  'subject-descending': SUBJECT_DESCENDING,
};
const FLAG_COLUMNS = {
  attachment: 'has_attachment',
  unread: 'is_unread',
  flagged: 'is_flagged',
  deleted: 'is_deleted',
} as const;
const TRIGRAM_ADDRESS_COLUMNS: Record<AddressField, string> = {
  from: 'sender',
  to: 'recipients',
  cc: 'recipients',
};
const ADDRESS_MATCH = `role = ?
      AND (name_folded LIKE ? ESCAPE '\\' OR email_folded LIKE ? ESCAPE '\\')`;
// The narrowed plan seeks address once per candidate and loses to the scan near a quarter of the messages.
const NARROWING_BOUND = 'max(1, ifnull((SELECT max(id) FROM message), 0) / 5)';

function selectIds(fragment: string): string {
  return `SELECT id FROM (${fragment})`;
}

/** NFC, without NUL: FTS5 reads a bound string up to its first NUL and then fails on the unterminated phrase. */
function cleaned(value: string): string {
  return value.normalize('NFC').replaceAll('\0', '');
}

function likePattern(value: string): string {
  return `%${value.replaceAll(/[\\%_]/g, '\\$&')}%`;
}

/** The text as one quoted FTS5 phrase, in one column or in all, so no part of it reads as query syntax. */
function columnPhrase(column: string | undefined, text: string): string {
  const phrase = `"${text.replaceAll('"', '""')}"`;
  return column === undefined ? phrase : `${column} : ${phrase}`;
}

function atomColumn(atom: TextAtom): string | undefined {
  return atom.field === 'subject' ? 'subject' : undefined;
}

function wordIndexPhrase(atom: TextAtom): string {
  // The word index stores CJK runs as bigrams; the trigram index keeps them whole.
  const text = bigramCjkRuns(cleaned(atom.value));
  return `${columnPhrase(atomColumn(atom), text)}${atom.prefix ? '*' : ''}`;
}

function trigramIndexPhrase(atom: TextAtom): string {
  return columnPhrase(atomColumn(atom), cleaned(atom.value));
}

function trigramLeaf(atom: TextAtom): Fragment {
  return {
    sql: 'SELECT rowid AS id FROM fts_tri WHERE fts_tri MATCH ?',
    params: [trigramIndexPhrase(atom)],
  };
}

function textLeaf(atom: TextAtom): Fragment {
  const fts: Fragment = {
    sql: 'SELECT rowid AS id FROM fts WHERE fts MATCH ?',
    params: [wordIndexPhrase(atom)],
  };
  if (!fitsTrigramPhrase(cleaned(atom.value))) return fts;
  return joinFragments([fts, trigramLeaf(atom)], 'UNION');
}

function textSearchOfAtom(atom: TextAtom): TextSearch {
  return textSearchOf(cleaned(atom.value));
}

function searchedTextLeaf(atom: TextAtom): Fragment {
  switch (textSearchOfAtom(atom)) {
    case 'words':
      return textLeaf(atom);
    case 'symbols':
      return trigramLeaf(atom);
    case 'none':
      return { sql: 'SELECT id FROM message WHERE 0', params: [] };
  }
}

/** The messages with a member location in a source that satisfies the condition on `source`. */
function messagesInSources(condition: string): string {
  return `SELECT l.message_id AS id FROM message_location l JOIN message lm ON lm.id = l.message_id
    WHERE ${memberLocationCondition('l', 'lm')} AND l.source_id IN (SELECT id FROM source WHERE ${condition})`;
}

function addressLeaf(field: AddressField, value: string): Fragment {
  const pattern = likePattern(foldCase(value));
  const matchParams = [field, pattern, pattern];
  if (!trigramFindsSubstring(value)) {
    return {
      sql: `SELECT message_id AS id FROM address WHERE ${ADDRESS_MATCH}`,
      params: matchParams,
    };
  }
  // Every address of the role is in this trigram column, so its matches include every LIKE match.
  const candidate = `candidate AS MATERIALIZED (
        SELECT rowid AS id FROM fts_tri WHERE fts_tri MATCH ? LIMIT ${NARROWING_BOUND})`;
  // Below the bound the LIMIT has cut nothing, so candidate holds every trigram match.
  const choice = `choice AS MATERIALIZED (SELECT count(*) < ${NARROWING_BOUND} AS narrowed FROM candidate)`;
  // As the outer loop of a CROSS JOIN, choice skips a whole branch; SQLite checks a WHERE subquery inside the loop.
  const narrowedBranch = `SELECT message_id AS id FROM choice CROSS JOIN address
        WHERE choice.narrowed AND message_id IN candidate AND ${ADDRESS_MATCH}`;
  // NOT INDEXED keeps SQLite from building an automatic index on role behind choice.
  const scanBranch = `SELECT message_id AS id FROM choice CROSS JOIN address NOT INDEXED
        WHERE NOT choice.narrowed AND ${ADDRESS_MATCH}`;
  return {
    sql: `WITH ${candidate},
      ${choice}
      ${narrowedBranch}
      UNION ALL
      ${scanBranch}`,
    params: [
      columnPhrase(TRIGRAM_ADDRESS_COLUMNS[field], value),
      ...matchParams,
      ...matchParams,
    ],
  };
}

/** The folded text `folder:` matches inside a stored folded path. */
export function folderMatchText(value: string): string {
  return foldCase(cleaned(value));
}

function substringLeaf({ field, value }: SubstringAtom): Fragment {
  if (field !== 'folder') return addressLeaf(field, cleaned(value));
  return {
    sql: messagesInSources(`folder_path_folded LIKE ? ESCAPE '\\'`),
    params: [likePattern(folderMatchText(value))],
  };
}

/** First second of the year, month or day in the zone. */
function startOfPeriod(atom: DateAtom, timeZone: string): number {
  return startOfLocalDay(
    { year: atom.year, month: atom.month ?? 1, day: atom.day ?? 1 },
    timeZone,
  );
}

function dateLeaf(atom: DateAtom, timeZone: string): Fragment {
  const comparison = atom.bound === 'after' ? '>=' : '<';
  return {
    sql: `SELECT id FROM message WHERE date ${comparison} ?`,
    params: [startOfPeriod(atom, timeZone)],
  };
}

function leafOf(atom: Atom, timeZone: string): Fragment {
  switch (atom.kind) {
    case 'text':
      return searchedTextLeaf(atom);
    case 'substring':
      return substringLeaf(atom);
    case 'flag':
      return {
        sql: `SELECT id FROM message WHERE ${FLAG_COLUMNS[atom.flag]} = 1`,
        params: [],
      };
    case 'date':
      return dateLeaf(atom, timeZone);
  }
}

function compileTerms(
  clauses: readonly (readonly Term[])[],
  timeZone: string,
): CompiledTerm[][] {
  return clauses.map((clause) =>
    clause.map(({ negated, atom }) => ({
      negated,
      leaf: leafOf(atom, timeZone),
    })),
  );
}

function unsearchableTermWarnings(ast: QueryAst): QueryWarning[] {
  return ast.clauses
    .flat()
    .filter(
      ({ atom }) => atom.kind === 'text' && textSearchOfAtom(atom) === 'none',
    )
    .map((term) => ({
      kind: 'unsearchable-term',
      token: printQuery({ clauses: [[term]] }),
    }));
}

function joinFragments(fragments: Fragment[], operator: string): Fragment {
  return {
    sql: fragments.map(({ sql }) => sql).join(` ${operator} `),
    params: fragments.flatMap(({ params }) => params),
  };
}

function termFragment({ negated, leaf }: CompiledTerm): Fragment {
  return {
    sql: selectIds(
      negated ? `${ALL_MESSAGES} EXCEPT ${selectIds(leaf.sql)}` : leaf.sql,
    ),
    params: leaf.params,
  };
}

function isExclusion(clause: CompiledTerm[]): boolean {
  const [only] = clause;
  return clause.length === 1 && only !== undefined && only.negated;
}

function hitSet(clauses: CompiledTerm[][]): Fragment | null {
  if (clauses.length === 0) return null;
  const positive = clauses.filter((clause) => !isExclusion(clause));
  const base: Fragment =
    positive.length === 0
      ? { sql: ALL_MESSAGES, params: [] }
      : joinFragments(
          positive.map((clause) => {
            const union = joinFragments(clause.map(termFragment), 'UNION');
            return { ...union, sql: selectIds(union.sql) };
          }),
          'INTERSECT',
        );
  const exclusions = clauses.filter(isExclusion).map((clause) => {
    const { leaf } = elementAt(clause, 0);
    return { sql: selectIds(leaf.sql), params: leaf.params };
  });
  return joinFragments([base, ...exclusions], 'EXCEPT');
}

function rankedTextAtoms(ast: QueryAst): TextAtom[] {
  return ast.clauses
    .flat()
    .flatMap(({ negated, atom }) =>
      !negated &&
      atom.kind === 'text' &&
      atom.field === 'any' &&
      textSearchOfAtom(atom) === 'words'
        ? [atom]
        : [],
    );
}

/** True exactly when sorting by relevance would rank the hits. */
export function hasRankedTerms(ast: QueryAst): boolean {
  return rankedTextAtoms(ast).length > 0;
}

function asksForDeleted(ast: QueryAst): boolean {
  return ast.clauses
    .flat()
    .some(
      ({ negated, atom }) =>
        !negated && atom.kind === 'flag' && atom.flag === 'deleted',
    );
}

export function compileQuery(
  ast: QueryAst,
  options: CompileOptions,
): CompiledQuery {
  const hits = hitSet(compileTerms(ast.clauses, options.timeZone));
  const hidesDeleted = !options.includeDeleted && !asksForDeleted(ast);
  const folderParams =
    options.folderPath === undefined ? [] : [options.folderPath];
  const whereWith = (deletedCondition: string | undefined) => {
    const conditions = [
      ...(hits === null ? [] : [`m.id IN (${hits.sql})`]),
      ...(options.folderPath === undefined
        ? []
        : [`m.id IN (${messagesInSources('folder_path = ?')})`]),
      ...(deletedCondition === undefined ? [] : [deletedCondition]),
    ];
    return conditions.length === 0 ? '' : `WHERE ${conditions.join(' AND ')}`;
  };
  const where = whereWith(hidesDeleted ? 'm.is_deleted = 0' : undefined);
  const hitParams = [...(hits?.params ?? []), ...folderParams];

  const ranked = options.sort === 'relevance' ? rankedTextAtoms(ast) : [];
  const rankSet =
    ranked.length === 0
      ? ''
      : 'WITH r AS MATERIALIZED (SELECT rowid AS id, bm25(fts) AS score FROM fts WHERE fts MATCH ?)';
  const rankJoin = ranked.length === 0 ? '' : 'LEFT JOIN r ON r.id = m.id';
  const rankParams =
    ranked.length === 0 ? [] : [ranked.map(wordIndexPhrase).join(' OR ')];
  const listingOrder =
    options.sort === 'relevance' ? NEWEST_FIRST : LISTING_ORDERS[options.sort];
  const order =
    ranked.length === 0
      ? listingOrder
      : `r.score IS NULL, r.score, ${listingOrder}`;

  const listed = (columns: string) => `${rankSet}
SELECT ${columns}
FROM message m ${rankJoin}
${where}
ORDER BY ${order}`;

  return {
    sql: `${listed(MESSAGE_ROW_COLUMNS)}
LIMIT ? OFFSET ?`,
    params: [...rankParams, ...hitParams, options.limit, options.offset],
    hitIdsSql: listed('m.id'),
    hitIdsParams: [...rankParams, ...hitParams],
    countSql: `SELECT count(*) FROM message m ${where}`,
    countParams: hitParams,
    hiddenDeletedCountSql: hidesDeleted
      ? `SELECT count(*) FROM message m ${whereWith('m.is_deleted = 1')}`
      : undefined,
    warnings: unsearchableTermWarnings(ast),
  };
}
