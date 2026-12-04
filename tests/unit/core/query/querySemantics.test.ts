import type { Database } from '@sqlite.org/sqlite-wasm';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Atom, QueryAst } from '../../../../src/core/query/ast';
import { compileQuery } from '../../../../src/core/query/compileQuery';
import { MAX_PAGE_SIZE } from '../../../../src/core/query/searchMessages';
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

  it('equals the set algebra of its terms', () => {
    fc.assert(
      fc.property(ast, fc.boolean(), (query, includeDeleted) => {
        expect([...ids(query, includeDeleted)].sort()).toEqual(
          [...expected(query, includeDeleted)].sort(),
        );
      }),
      runs,
    );
  });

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
