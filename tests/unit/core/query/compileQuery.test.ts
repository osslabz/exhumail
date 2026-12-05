import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { foldCase } from '../../../../src/core/foldCase';
import { indexArchive } from '../../../../src/core/index/indexer';
import type { QueryAst } from '../../../../src/core/query/ast';
import {
  compileQuery,
  hasRankedTerms,
  MESSAGE_ROWS_BY_ID_SQL,
  type CompileOptions,
  type SqlParam,
} from '../../../../src/core/query/compileQuery';
import { parseQuery } from '../../../../src/core/query/parseQuery';
import {
  corpusMessage,
  mbox,
  memoryMailboxFile,
  testDeps,
} from '../../helpers/corpusMessage';
import {
  initTestSqlite,
  openPreparedDatabase,
} from '../../helpers/indexTestDb';
import { buildQueryCorpus } from '../../helpers/queryCorpus';
import { queryAstArbitrary, queryTextArbitrary } from './queryArbitraries';

// A fixed seed keeps CI deterministic; a counterexample reproduces on every run.
const runs = { numRuns: 300, seed: 20261130 };

const optionsArbitrary: fc.Arbitrary<CompileOptions> = fc.record({
  sort: fc.constantFrom(
    'relevance' as const,
    'newest' as const,
    'oldest' as const,
    'sender-ascending' as const,
    'sender-descending' as const,
    'subject-ascending' as const,
    'subject-descending' as const,
  ),
  includeDeleted: fc.boolean(),
  limit: fc.integer({ min: 1, max: 500 }),
  offset: fc.integer({ min: 0, max: 1000 }),
  folderPath: fc.option(fc.string(), { nil: undefined }),
  timeZone: fc.constantFrom('UTC', 'Europe/Berlin', 'America/Sao_Paulo'),
});

const parsedAstArbitrary: fc.Arbitrary<QueryAst> = queryTextArbitrary.map(
  (text) => parseQuery(text).ast,
);

const anyAst = fc.oneof(queryAstArbitrary, parsedAstArbitrary);

const placeholders = (sql: string) => (sql.match(/\?/g) ?? []).length;

const ADDRESS_SCAN = `SELECT message_id AS id FROM address WHERE role = ?
      AND (name_folded LIKE ? ESCAPE '\\' OR email_folded LIKE ? ESCAPE '\\')`;

const options: CompileOptions = {
  sort: 'newest',
  includeDeleted: false,
  limit: 10,
  offset: 0,
  timeZone: 'UTC',
};

function compile(query: string, overrides: Partial<CompileOptions> = {}) {
  return compileQuery(parseQuery(query).ast, { ...options, ...overrides });
}

describe('compileQuery properties', () => {
  let db: Database;

  beforeAll(async () => {
    db = await buildQueryCorpus();
  });

  afterAll(() => {
    db.close();
  });

  it.each(['newest', 'oldest'] as const)(
    'walks the date index for the unfiltered %s list',
    (sort) => {
      const compiled = compile('', { sort });
      const plan = db
        .selectArrays(`EXPLAIN QUERY PLAN ${compiled.sql}`, compiled.params)
        .map((row) => row[3]);
      expect(plan).toEqual(['SCAN m USING INDEX message_date']);
    },
  );

  it.each([
    ['sender-ascending', 'message_sender_sort'],
    ['sender-descending', 'message_sender_sort'],
    ['subject-ascending', 'message_subject_sort'],
    ['subject-descending', 'message_subject_sort'],
  ] as const)('walks the index for the unfiltered %s list', (sort, index) => {
    const compiled = compile('', { sort });
    const plan = db
      .selectArrays(`EXPLAIN QUERY PLAN ${compiled.sql}`, compiled.params)
      .map((row) => row[3]);
    expect(plan).toEqual([`SCAN m USING INDEX ${index}`]);
  });

  it('reads a page of rows by id through the primary key', () => {
    const plan = db
      .selectArrays(`EXPLAIN QUERY PLAN ${MESSAGE_ROWS_BY_ID_SQL}`, ['[3,1]'])
      .map((row) => row[3]);
    expect(plan).toContain('SEARCH m USING INTEGER PRIMARY KEY (rowid=?)');
    expect(
      db.selectArrays(MESSAGE_ROWS_BY_ID_SQL, ['[3,1,2]']).map(([id]) => id),
    ).toEqual([3, 1, 2]);
  });

  it.each([
    ['from:mueller', 'sender : "mueller"'],
    ['to:mueller', 'recipients : "mueller"'],
    ['cc:mueller', 'recipients : "mueller"'],
  ])(
    'plans an address search as a narrowed and a scanning branch behind one choice: %s',
    (query, phrase) => {
      const compiled = compile(query);
      expect(compiled.sql).toContain('fts_tri MATCH ?');
      expect(compiled.params).toContain(phrase);
      const plan = db
        .selectArrays(`EXPLAIN QUERY PLAN ${compiled.sql}`, compiled.params)
        .map((row) => row[3]);
      expect(plan).toEqual([
        'SEARCH m USING INTEGER PRIMARY KEY (rowid=?)',
        'LIST SUBQUERY 9',
        'COMPOUND QUERY',
        'LEFT-MOST SUBQUERY',
        'MATERIALIZE choice',
        'MATERIALIZE candidate',
        'SCALAR SUBQUERY 1',
        'SEARCH message',
        'SCAN fts_tri VIRTUAL TABLE INDEX 0:M3',
        'SCAN candidate',
        'SCALAR SUBQUERY 3',
        'SEARCH message',
        'SCAN choice',
        'SEARCH address USING INDEX address_message (message_id=?)',
        'LIST SUBQUERY 5',
        'SCAN candidate',
        'UNION ALL',
        'SCAN choice',
        'SCAN address',
        'USE TEMP B-TREE FOR ORDER BY',
      ]);
    },
  );

  it('emits one placeholder per parameter', () => {
    fc.assert(
      fc.property(anyAst, optionsArbitrary, (ast, opts) => {
        const compiled = compileQuery(ast, opts);
        expect(placeholders(compiled.sql)).toBe(compiled.params.length);
        expect(placeholders(compiled.hitIdsSql)).toBe(
          compiled.hitIdsParams.length,
        );
        expect(placeholders(compiled.countSql)).toBe(
          compiled.countParams.length,
        );
        if (compiled.hiddenDeletedCountSql !== undefined) {
          expect(placeholders(compiled.hiddenDeletedCountSql)).toBe(
            compiled.countParams.length,
          );
        }
      }),
      runs,
    );
  });

  it('compiled SQL runs on the corpus', () => {
    fc.assert(
      fc.property(anyAst, optionsArbitrary, (ast, opts) => {
        const compiled = compileQuery(ast, opts);
        db.selectArrays(compiled.sql, compiled.params);
        db.selectValues(
          compiled.hitIdsSql,
          compiled.hitIdsParams.length === 0
            ? undefined
            : compiled.hitIdsParams,
        );
        for (const sql of [compiled.countSql, compiled.hiddenDeletedCountSql]) {
          if (sql === undefined) continue;
          db.selectArrays(
            sql,
            compiled.countParams.length === 0
              ? undefined
              : compiled.countParams,
          );
        }
      }),
      runs,
    );
  });

  it('lists the hit ids in the order of the paged query', () => {
    for (const sort of [
      'relevance',
      'newest',
      'oldest',
      'sender-ascending',
      'subject-descending',
    ] as const) {
      for (const query of ['', 'rechnung', 'from:alice', '-is:unread']) {
        const compiled = compile(query, { sort, limit: 500 });
        const paged = db
          .selectArrays(compiled.sql, compiled.params)
          .map(([id]) => id);
        expect(
          db.selectValues(
            compiled.hitIdsSql,
            compiled.hitIdsParams.length === 0
              ? undefined
              : compiled.hitIdsParams,
          ),
        ).toEqual(paged);
      }
    }
  });

  it('keeps user text out of the SQL', () => {
    const word = fc.stringMatching(/^zq[a-z]{4,8}$/);
    const atom = fc.oneof(
      fc.record({
        kind: fc.constant('text' as const),
        field: fc.constantFrom('any' as const, 'subject' as const),
        value: word,
        prefix: fc.boolean(),
      }),
      fc.record({
        kind: fc.constant('substring' as const),
        field: fc.constantFrom(
          'from' as const,
          'to' as const,
          'cc' as const,
          'folder' as const,
        ),
        value: word,
      }),
    );
    const ast = fc.array(
      fc.array(fc.record({ negated: fc.boolean(), atom }), {
        minLength: 1,
        maxLength: 3,
      }),
      { minLength: 1, maxLength: 3 },
    );
    fc.assert(
      fc.property(ast, optionsArbitrary, word, (clauses, opts, folder) => {
        const compiled = compileQuery(
          { clauses },
          { ...opts, folderPath: folder },
        );
        expect(compiled.sql).not.toContain('zq');
        expect(compiled.countSql).not.toContain('zq');
        expect(compiled.hitIdsSql).not.toContain('zq');
        expect(compiled.hiddenDeletedCountSql ?? '').not.toContain('zq');
        expect(compiled.params.some((p) => String(p).includes('zq'))).toBe(
          true,
        );
      }),
      runs,
    );
  });
});

describe('compileQuery', () => {
  it('quotes a phrase with doubled quotes and adds the prefix star', () => {
    const { params } = compile('subject:ab*');
    expect(params).toContain('subject : "ab"*');
    const quoted = compileQuery(
      {
        clauses: [
          [
            {
              negated: false,
              atom: { kind: 'text', field: 'any', value: 'a"b', prefix: false },
            },
          ],
        ],
      },
      options,
    );
    expect(quoted.params).toContain('"a""b"');
  });

  it('searches the trigram table only for values of three code points or more', () => {
    expect(compile('ab').sql).not.toContain('fts_tri');
    expect(compile('abc').sql).toContain('fts_tri');
    expect(compile('𝒜𝒜').sql).not.toContain('fts_tri');
    expect(compile('𝒜𝒜𝒜').sql).toContain('fts_tri');
  });

  it('normalises values to NFC', () => {
    expect(compile('Büro').params).toContain('"Büro"');
  });

  it('splits CJK runs into bigrams for the word index only', () => {
    const { params } = compile('東京都');
    expect(params).toContain('" 東京 京都 "');
    expect(params).toContain('"東京都"');
  });

  it('searches text without word characters in the trigram table only', () => {
    for (const query of ['"..."', '$$$', ':-)', '😀😀😀']) {
      const compiled = compile(query);
      expect(compiled.sql).toContain('FROM fts_tri WHERE fts_tri MATCH ?');
      expect(compiled.sql).not.toContain('FROM fts WHERE');
      expect(compiled.warnings).toEqual([]);
    }
    expect(compile('subject:!!!').params).toContain('subject : "!!!"');
  });

  it('matches nothing and warns for a term it cannot search', () => {
    for (const [query, token] of [
      ['"  "', '"  "'],
      ['!!', '!!'],
      ['😀', '😀'],
      ['subject:"!"', 'subject:!'],
      ['-"-"', '-"-"'],
    ] as const) {
      const compiled = compile(query);
      expect(compiled.sql).not.toContain('MATCH');
      expect(compiled.params).toEqual([10, 0]);
      expect(compiled.warnings).toEqual([{ kind: 'unsearchable-term', token }]);
    }
    expect(compile('a OR !!').params).toEqual(compile('a').params);
  });

  it('binds an address value as one quoted phrase', () => {
    const compiled = compileQuery(
      {
        clauses: [
          [
            {
              negated: false,
              atom: { kind: 'substring', field: 'to', value: 'a" OR b*' },
            },
          ],
        ],
      },
      options,
    );
    expect(compiled.sql).not.toContain('a"');
    expect(compiled.params).toContain('recipients : "a"" OR b*"');
  });

  it('keeps the scan for an address value under three characters', () => {
    const compiled = compile('from:ab');
    expect(compiled.sql).toContain(ADDRESS_SCAN);
    expect(compiled.sql).not.toContain('fts_tri');
    expect(compiled.params).toEqual(['from', '%ab%', '%ab%', 10, 0]);
  });

  it('keeps the scan for an address value over 1000 characters', () => {
    expect(compile(`from:${'a'.repeat(1000)}`).sql).toContain('fts_tri');
    const compiled = compile(`from:${'a'.repeat(1001)}`);
    expect(compiled.sql).toContain(ADDRESS_SCAN);
    expect(compiled.sql).not.toContain('fts_tri');
  });

  it.each(['from:İnci', 'from:q\u0308rs', 'to:ᎠᎡᎢ', 'cc:ᲐᲑᲒ', 'from:abc😀'])(
    'keeps the scan for a character not known to fold alike: %s',
    (query) => {
      const compiled = compile(query);
      expect(compiled.sql).toContain(ADDRESS_SCAN);
      expect(compiled.sql).not.toContain('fts_tri');
    },
  );

  it.each([
    ['from:ab', 'from', 'ab'],
    ['from: and 1001 letters', 'from', 'a'.repeat(1001)],
    ['from:İnci', 'from', 'İnci'],
    ['from:q̈rs', 'from', 'q̈rs'],
    ['to:ᎠᎡᎢ', 'to', 'ᎠᎡᎢ'],
    ['cc:ᲐᲑᲒ', 'cc', 'ᲐᲑᲒ'],
    ['from:abc😀', 'from', 'abc😀'],
  ])(
    'compiles a value it may not narrow to the bare scan: %s',
    (_, field, value) => {
      const compiled = compile(`${field}:${value}`);
      const pattern = `%${foldCase(value.normalize('NFC'))}%`;
      expect(compiled.countSql).toBe(
        `SELECT count(*) FROM message m WHERE m.id IN (SELECT id FROM (SELECT id FROM (${ADDRESS_SCAN}))) AND m.is_deleted = 0`,
      );
      expect(compiled.countParams).toEqual([field, pattern, pattern]);
    },
  );

  it('escapes LIKE wildcards', () => {
    expect(compile('from:100%_\\x').params).toContain('%100\\%\\_\\\\x%');
  });

  it('hides deleted messages unless asked or searched for', () => {
    expect(compile('').sql).toContain('is_deleted = 0');
    expect(compile('', { includeDeleted: true }).sql).not.toContain(
      'is_deleted = 0',
    );
    expect(compile('is:deleted').sql).not.toContain('is_deleted = 0');
    expect(compile('-is:deleted').sql).toContain('is_deleted = 0');
  });

  it('binds the folder path in both statements', () => {
    const compiled = compile('abc', { folderPath: 'Mail/Inbox' });
    expect(compiled.sql).toContain('folder_path = ?');
    expect(compiled.params).toContain('Mail/Inbox');
    expect(compiled.countParams).toContain('Mail/Inbox');
    expect(compiled.countSql).toContain('folder_path = ?');
  });

  it('matches folder: against the folded folder path', () => {
    const compiled = compile('folder:BÜRO');
    expect(compiled.sql).toContain('folder_path_folded LIKE ?');
    expect(compiled.params).toContain('%büro%');
    expect(compiled.params).not.toContain('%BÜRO%'.normalize('NFD'));
  });

  it('counts the hidden deleted messages with the same parameters', () => {
    const compiled = compile('abc', { folderPath: 'Mail/Inbox' });
    expect(compiled.hiddenDeletedCountSql).toBe(
      compiled.countSql.replace('m.is_deleted = 0', 'm.is_deleted = 1'),
    );
    expect(compile('', { includeDeleted: true }).hiddenDeletedCountSql).toBe(
      undefined,
    );
    expect(compile('is:deleted').hiddenDeletedCountSql).toBe(undefined);
  });

  it('adds the rank join only for relevance with free text', () => {
    expect(compile('abc', { sort: 'relevance' }).sql).toContain('bm25');
    expect(compile('abc').sql).not.toContain('bm25');
    expect(compile('-abc', { sort: 'relevance' }).sql).not.toContain('bm25');
    expect(compile('subject:abc', { sort: 'relevance' }).sql).not.toContain(
      'bm25',
    );
    expect(compile('from:abc', { sort: 'relevance' }).sql).not.toContain(
      'bm25',
    );
  });

  it('orders newest first, undated last, ties by id', () => {
    expect(compile('abc').sql).toMatch(
      /ORDER BY m\.date DESC, m\.id DESC\s+LIMIT \? OFFSET \?$/,
    );
    expect(compile('abc', { sort: 'relevance' }).sql).toMatch(
      /ORDER BY r\.score IS NULL, r\.score, m\.date DESC, m\.id DESC\s+LIMIT \? OFFSET \?$/,
    );
  });

  it('does not rank when sorting oldest first', () => {
    expect(compile('abc', { sort: 'oldest' }).sql).not.toContain('bm25');
  });

  it.each([
    ['rechnung', true],
    ['a OR from:b', true],
    ['from:ada', false],
    ['-rechnung', false],
    ['subject:x', false],
    ['!!!', false],
    ['', false],
  ])('tells whether %j has ranked terms', (query, expected) => {
    expect(hasRankedTerms(parseQuery(query).ast)).toBe(expected);
  });

  it('orders oldest first, undated last, ties by id', () => {
    expect(compile('abc', { sort: 'oldest' }).sql).toMatch(
      /ORDER BY m\.date ASC NULLS LAST, m\.id ASC\s+LIMIT \? OFFSET \?$/,
    );
  });

  it.each([
    ['sender-ascending', 'm.sender_sort ASC NULLS LAST, m.id ASC'],
    ['sender-descending', 'm.sender_sort DESC, m.id DESC'],
    ['subject-ascending', 'm.subject_sort ASC NULLS LAST, m.id ASC'],
    ['subject-descending', 'm.subject_sort DESC, m.id DESC'],
  ] as const)('orders %s with blanks last and ties by id', (sort, order) => {
    const { sql } = compile('abc', { sort });
    expect(sql).toContain(`ORDER BY ${order}\nLIMIT ? OFFSET ?`);
    expect(sql).not.toContain('bm25');
  });

  it('materialises the rank set once', () => {
    expect(compile('abc', { sort: 'relevance' }).sql).toMatch(
      /^WITH r AS MATERIALIZED \(SELECT rowid AS id, bm25\(fts\)/,
    );
  });

  it.each([
    ['after:2020', 1577833200],
    ['after:2020-03', 1583017200],
    ['after:2020-03-15', 1584226800],
    ['after:2020-12-31', 1609369200],
  ])(
    'starts the day, month or year of %s at Berlin midnight',
    (query, seconds) => {
      expect(compile(query, { timeZone: 'Europe/Berlin' }).params[0]).toBe(
        seconds,
      );
    },
  );

  it('does not map years below 100 into the 1900s', () => {
    const firstDayOfYear50 = new Date(0);
    firstDayOfYear50.setUTCFullYear(50, 0, 1);
    const { params } = compileQuery(
      {
        clauses: [
          [
            {
              negated: false,
              atom: { kind: 'date', bound: 'after', year: 50 },
            },
          ],
        ],
      },
      options,
    );
    expect(params[0]).toBe(firstDayOfYear50.getTime() / 1000);
  });

  it('drops NUL from user text', () => {
    expect(compile('ab\u0000c').params).toContain('"abc"');
  });
});

describe('compileQuery on a selective and a common address value', () => {
  let sqlite3: Sqlite3Static;
  let db: Database;

  beforeAll(async () => {
    sqlite3 = await initTestSqlite();
    db = openPreparedDatabase(sqlite3);
    // Ten messages put the bound at two trigram candidates; only m1 is from Zelda.
    const messages = Array.from({ length: 10 }, (_, index) =>
      corpusMessage({
        from: index === 0 ? 'Zelda <zelda@shared.org>' : `p${index}@shared.org`,
        to: Array.from({ length: 5 }, (_, slot) => `r${index}${slot}@x.net`),
        subject: `m${index + 1}`,
        body: 'text',
        messageId: `<m${index + 1}@shared.org>`,
      }),
    );
    await indexArchive(
      [memoryMailboxFile('Inbox', mbox(...messages))],
      testDeps(db),
    );
  });

  afterAll(() => {
    db.close();
  });

  function fullScanSteps(sql: string, params: SqlParam[]): number {
    const statement = db.prepare(sql);
    try {
      statement.bind(params);
      while (statement.step());
      return Number(
        sqlite3.capi.sqlite3_stmt_status(
          statement,
          sqlite3.capi.SQLITE_STMTSTATUS_FULLSCAN_STEP,
          0,
        ),
      );
    } finally {
      statement.finalize();
    }
  }

  it('reads the address table only for a value at or above the bound', () => {
    const addressRows = Number(db.selectValue('SELECT count(*) FROM address'));
    const selective = compile('from:zelda');
    const common = compile('from:shared');
    expect(
      fullScanSteps(selective.countSql, selective.countParams),
    ).toBeLessThan(addressRows);
    expect(
      fullScanSteps(common.countSql, common.countParams),
    ).toBeGreaterThanOrEqual(addressRows);
  });
});
