import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MessageParseError } from '../../../../src/core/errors';
import { foldCase } from '../../../../src/core/foldCase';
import { indexArchive } from '../../../../src/core/index/indexer';
import type {
  ParsedAddress,
  ParsedMessage,
} from '../../../../src/core/parse/parseMessage';
import type { Atom, QueryAst } from '../../../../src/core/query/ast';
import { compileQuery } from '../../../../src/core/query/compileQuery';
import { MAX_PAGE_SIZE } from '../../../../src/core/query/searchMessages';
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

// A fixed seed keeps CI deterministic; a counterexample reproduces on every run.
const runs = { numRuns: 300, seed: 20261130 };

const word = fc.constantFrom(
  'rechnung',
  'invoice',
  'report',
  'meeting',
  'quarterly',
  'urgent',
  'budget',
  'muller',
  '$$$',
  '!!',
);

const atom: fc.Arbitrary<Atom> = fc.oneof(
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
    value: fc.constantFrom(
      'alice',
      'bob',
      'carol',
      'archiv',
      'inbox',
      'example',
    ),
  }),
  fc.record({
    kind: fc.constant('flag' as const),
    flag: fc.constantFrom(
      'attachment' as const,
      'unread' as const,
      'flagged' as const,
      'deleted' as const,
    ),
  }),
  fc.record({
    kind: fc.constant('date' as const),
    bound: fc.constantFrom('before' as const, 'after' as const),
    year: fc.integer({ min: 2018, max: 2021 }),
    month: fc.option(fc.integer({ min: 1, max: 12 }), { nil: undefined }),
  }),
);

const ast: fc.Arbitrary<QueryAst> = fc.record({
  clauses: fc.array(
    fc.array(fc.record({ negated: fc.boolean(), atom }), {
      minLength: 1,
      maxLength: 3,
    }),
    { maxLength: 4 },
  ),
});

describe('compiled query semantics', () => {
  let db: Database;

  beforeAll(async () => {
    db = await buildQueryCorpus();
  });

  afterAll(() => {
    db.close();
  });

  function ids(query: QueryAst, includeDeleted: boolean): Set<number> {
    const { sql, params } = compileQuery(query, {
      sort: 'newest',
      includeDeleted,
      limit: MAX_PAGE_SIZE,
      offset: 0,
      timeZone: 'UTC',
    });
    return new Set(db.selectArrays(sql, params).map(([id]) => id as number));
  }

  /** Sets of ids as plain JavaScript: AND over clauses, OR within a clause. */
  function expected(query: QueryAst, includeDeleted: boolean): Set<number> {
    const everything = ids({ clauses: [] }, true);
    const hits = (term: QueryAst['clauses'][number][number]) => {
      const matching = ids({ clauses: [[{ ...term, negated: false }]] }, true);
      return term.negated
        ? new Set([...everything].filter((id) => !matching.has(id)))
        : matching;
    };
    let result = everything;
    for (const clause of query.clauses) {
      const clauseHits = new Set(clause.flatMap((term) => [...hits(term)]));
      result = new Set([...result].filter((id) => clauseHits.has(id)));
    }
    const asksForDeleted = query.clauses
      .flat()
      .some(
        (term) =>
          !term.negated &&
          term.atom.kind === 'flag' &&
          term.atom.flag === 'deleted',
      );
    if (includeDeleted || asksForDeleted) return result;
    const live = ids({ clauses: [] }, false);
    return new Set([...result].filter((id) => live.has(id)));
  }

  // 300 runs of several queries each take about 1.2 s alone; the margin covers a loaded machine.
  it('equals the set algebra of its terms', () => {
    fc.assert(
      fc.property(ast, fc.boolean(), (query, includeDeleted) => {
        expect([...ids(query, includeDeleted)].sort()).toEqual(
          [...expected(query, includeDeleted)].sort(),
        );
      }),
      runs,
    );
  }, 30_000);

  it('lists deleted messages and live matches for is:deleted OR terms', () => {
    const deletedFlag = {
      negated: false,
      atom: { kind: 'flag', flag: 'deleted' },
    } as const;
    const liveTerm = fc
      .record({ negated: fc.boolean(), atom })
      .filter(({ atom }) => !(atom.kind === 'flag' && atom.flag === 'deleted'));
    fc.assert(
      fc.property(
        fc.array(liveTerm, { minLength: 1, maxLength: 3 }),
        (terms) => {
          const deleted = ids({ clauses: [[deletedFlag]] }, false);
          const live = ids({ clauses: [terms] }, false);
          expect(
            [...ids({ clauses: [[deletedFlag, ...terms]] }, false)].sort(),
          ).toEqual([...new Set([...deleted, ...live])].sort());
        },
      ),
      runs,
    );
  });

  it('keeps AND above OR in the pinned queries', () => {
    const text = (value: string): Atom => ({
      kind: 'text',
      field: 'any',
      value,
      prefix: false,
    });
    const query: QueryAst = {
      clauses: [
        [
          {
            negated: false,
            atom: { kind: 'substring', field: 'from', value: 'alice' },
          },
        ],
        [
          { negated: false, atom: text('invoice') },
          { negated: false, atom: text('urgent') },
        ],
      ],
    };
    expect(ids(query, false).size).toBe(0);
  });
});

const QUERY_CHARACTERS = [
  ...'abisABIS12.@_%\\üÜßẞİıΣσςᎠꭰ "*:',
  String.fromCodePoint(0x308),
  String.fromCodePoint(0x307),
  String.fromCodePoint(0x1d49c),
];
const addressText = fc.string({
  unit: fc.constantFrom(...QUERY_CHARACTERS, String.fromCodePoint(0)),
  maxLength: 8,
});
const addressArbitrary = fc.record({ name: addressText, email: addressText });
/** The addresses of a message by role, the first `from` being the listed sender; null when it fails to parse. */
const storedMessage = fc.option(
  fc.record({
    from: fc.array(addressArbitrary, { maxLength: 3 }),
    to: fc.array(addressArbitrary, { maxLength: 3 }),
    cc: fc.array(addressArbitrary, { maxLength: 2 }),
  }),
  { nil: null, freq: 8 },
);
type StoredMessage = NonNullable<
  typeof storedMessage extends fc.Arbitrary<infer T> ? T : never
>;

function parsedMessage(subject: string, stored: StoredMessage): ParsedMessage {
  const addresses: ParsedAddress[] = (['from', 'to', 'cc'] as const).flatMap(
    (role) => stored[role].map((address) => ({ role, ...address })),
  );
  const [from] = stored.from;
  return {
    subject,
    addresses,
    ...(from === undefined ? {} : { from }),
    bodyText: '',
    attachments: [],
    hasAttachment: false,
  };
}

const randomCase = fc.constantFrom(
  (text: string) => text,
  (text: string) => text.toUpperCase(),
  (text: string) => text.toLowerCase(),
  (text: string) => text.normalize('NFD'),
);

/** Arbitrary values, and pieces of the role's stored text in another case or form so that many of them match. */
function queryValue(
  messages: (StoredMessage | null)[],
  role: 'from' | 'to' | 'cc',
): fc.Arbitrary<string> {
  const storedTexts = messages
    .flatMap((message) =>
      message === null
        ? []
        : message[role].flatMap(({ name, email }) => [name, email]),
    )
    .filter((text) => text !== '');
  const arbitrary = fc.string({
    unit: fc.constantFrom(...QUERY_CHARACTERS),
    minLength: 1,
    maxLength: 6,
  });
  if (storedTexts.length === 0) return arbitrary;
  const piece = fc
    .tuple(
      fc.constantFrom(...storedTexts),
      fc.nat(),
      fc.integer({ min: 1, max: 6 }),
      randomCase,
    )
    .map(([text, start, length, recase]) => {
      const characters = [...text];
      const from = start % characters.length;
      return recase(characters.slice(from, from + length).join(''));
    });
  return fc.oneof({ arbitrary, weight: 1 }, { arbitrary: piece, weight: 3 });
}

const addressScenario = fc
  .array(storedMessage, { minLength: 1, maxLength: 6 })
  .chain((messages) =>
    fc
      .constantFrom('from' as const, 'to' as const, 'cc' as const)
      .chain((field) =>
        fc.record({
          messages: fc.constant(messages),
          value: queryValue(messages, field),
          field: fc.constant(field),
        }),
      ),
  );

// QUERY_CHARACTERS holds neither z nor q, so no generated value shares a trigram with this text.
const PADDING_TEXT = 'zqzq';
const paddingAddress = { name: '', email: PADDING_TEXT };
const PADDING_MESSAGE: StoredMessage = {
  from: [paddingAddress],
  to: [paddingAddress],
  cc: [paddingAddress],
};

describe('address search semantics', () => {
  let sqlite3: Sqlite3Static;

  beforeAll(async () => {
    sqlite3 = await initTestSqlite();
  });

  /** Indexes the messages, then `padding` messages whose addresses no generated value finds. */
  async function indexed(
    realMessages: (StoredMessage | null)[],
    padding: number,
  ): Promise<Database> {
    const messages = [
      ...realMessages,
      ...Array.from({ length: padding }, () => PADDING_MESSAGE),
    ];
    const db = openPreparedDatabase(sqlite3);
    const subjects = messages.map((_, index) => `m${index}`);
    await indexArchive(
      [
        memoryMailboxFile(
          'Inbox',
          mbox(
            ...subjects.map((subject) =>
              corpusMessage({
                from: 'a@example.org',
                to: ['b@example.org'],
                subject,
                body: 'text',
              }),
            ),
          ),
        ),
      ],
      testDeps(db, {
        parse: (bytes) => {
          const index = Number(
            /Subject: m(\d+)/.exec(new TextDecoder().decode(bytes))?.[1],
          );
          const stored = messages[index];
          return stored === null || stored === undefined
            ? Promise.reject(new MessageParseError('failed on purpose'))
            : Promise.resolve(parsedMessage(`m${index}`, stored));
        },
      }),
    );
    return db;
  }

  /** Today's LIKE condition applied to every address row. */
  function likeMatches(db: Database, role: string, value: string): number[] {
    const folded = foldCase(value.normalize('NFC').replaceAll('\0', ''));
    const pattern = `%${folded.replaceAll(/[\\%_]/g, '\\$&')}%`;
    return db
      .selectValues(
        `SELECT DISTINCT message_id FROM address WHERE role = ?
          AND (name_folded LIKE ? ESCAPE '\\' OR email_folded LIKE ? ESCAPE '\\')`,
        [role, pattern, pattern],
      )
      .map(Number);
  }

  function leafIds(db: Database, atom: Atom, negated: boolean): number[] {
    const { sql, params } = compileQuery(
      { clauses: [[{ negated, atom }]] },
      {
        sort: 'newest',
        includeDeleted: true,
        limit: MAX_PAGE_SIZE,
        offset: 0,
        timeZone: 'UTC',
      },
    );
    return db.selectArrays(sql, params).map(([id]) => Number(id));
  }

  /** The candidate count below which the address leaf narrows, as compileQuery computes it. */
  function narrowingBound(db: Database): number {
    return Number(
      db.selectValue('SELECT max(1, ifnull(max(id), 0) / 5) FROM message'),
    );
  }

  /** Every address leaf on the scenario's messages plus `padding` equals the LIKE over every address row. */
  async function assertLeafEqualsLike(padding: number) {
    await fc.assert(
      fc.asyncProperty(addressScenario, async ({ messages, value, field }) => {
        const db = await indexed(messages, padding);
        try {
          if (padding > 0) {
            // Padding holds no trigram of the value, so at most the scenario's messages are candidates.
            expect(narrowingBound(db)).toBeGreaterThan(messages.length);
          }
          const all = db.selectValues('SELECT id FROM message').map(Number);
          const matches = likeMatches(db, field, value);
          const atom: Atom = { kind: 'substring', field, value };
          const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b);
          expect(sorted(leafIds(db, atom, false))).toEqual(sorted(matches));
          expect(sorted(leafIds(db, atom, true))).toEqual(
            sorted(all.filter((id) => !matches.includes(id))),
          );
        } finally {
          db.close();
        }
      }),
      runs,
    );
  }

  it('finds exactly the messages whose address rows the LIKE matches', async () => {
    await assertLeafEqualsLike(0);
  }, 120_000);

  it('finds exactly the LIKE matches through the narrowed branch', async () => {
    expect(QUERY_CHARACTERS.join('')).not.toMatch(/[zq]/i);
    await assertLeafEqualsLike(30);
  }, 120_000);
});
