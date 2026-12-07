import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { daysInMonth, type QueryAst } from '../../../../src/core/query/ast.ts';
import { parseQuery } from '../../../../src/core/query/parseQuery.ts';
import { printQuery } from '../../../../src/core/query/printQuery.ts';
import {
  EMPTY_QUERY_FORM,
  astToForm,
  formFromQuery,
  formToAst,
  formToQuery,
  type QueryForm,
} from '../../../../src/ui/search/queryForm.ts';
import {
  queryAstArbitrary,
  queryTextArbitrary,
} from '../../core/query/queryArbitraries.ts';

const runs = { numRuns: 1000, seed: 20261201 };

/** Clause order is not meaning, and a coarse date means its first day. */
function canonical(ast: QueryAst): string[] {
  return ast.clauses
    .map((clause) =>
      printQuery({
        clauses: [
          clause.map((term) =>
            term.atom.kind === 'date'
              ? {
                  ...term,
                  atom: {
                    ...term.atom,
                    month: term.atom.month ?? 1,
                    day: term.atom.day ?? 1,
                  },
                }
              : term,
          ),
        ],
      }),
    )
    .sort();
}

const HARD_VALUES = [
  'OR',
  '-x',
  'x*',
  '*',
  '-',
  'from:x',
  'is:unread',
  'a b',
  ' a ',
  'a b',
  ' ',
  '"',
  'a"b',
  'a:b',
  'Müller',
  'Müller',
];

const fieldText = fc.oneof(
  fc.constantFrom(...HARD_VALUES),
  fc
    .array(fc.constantFrom(...HARD_VALUES), { minLength: 1, maxLength: 3 })
    .map((values) => values.join(' ')),
  fc.string({ unit: 'binary', maxLength: 10 }),
);

const pad = (n: number, width: number) => String(n).padStart(width, '0');

/** Years at both bounds, month ends and leap days. */
const edgeDay = fc
  .record({
    year: fc.oneof(
      fc.constantFrom(1000, 1001, 1900, 2000, 2020, 2024, 9998, 9999),
      fc.integer({ min: 1000, max: 9999 }),
    ),
    month: fc.integer({ min: 1, max: 12 }),
    pick: fc.constantFrom('first', 'last', 'leap', 'any'),
    any: fc.integer({ min: 1, max: 31 }),
  })
  .map(({ year, month, pick, any }) => {
    const last = daysInMonth(year, month);
    const day =
      pick === 'first'
        ? 1
        : pick === 'last'
          ? last
          : pick === 'leap'
            ? 29
            : Math.min(any, last);
    return `${pad(year, 4)}-${pad(month, 2)}-${pad(Math.min(day, last), 2)}`;
  });

const dateField = fc.oneof(edgeDay, fc.constant(''), fieldText);

const queryFormArbitrary: fc.Arbitrary<QueryForm> = fc.record({
  from: fieldText,
  to: fieldText,
  subject: fieldText,
  words: fieldText,
  exclude: fieldText,
  dateFrom: dateField,
  dateTo: dateField,
  attachment: fc.boolean(),
  unread: fc.boolean(),
  flagged: fc.boolean(),
  deleted: fc.boolean(),
});

describe('queryForm properties', () => {
  it('keeps the meaning of any query', () => {
    fc.assert(
      fc.property(queryAstArbitrary, (ast) => {
        expect(canonical(formToAst(astToForm(ast)))).toEqual(canonical(ast));
      }),
      runs,
    );
  });

  it('is stable once normalized', () => {
    fc.assert(
      fc.property(queryAstArbitrary, (ast) => {
        const form = astToForm(ast);
        expect(formFromQuery(formToQuery(form))).toEqual(form);
      }),
      runs,
    );
  });

  it('keeps the meaning of any typed text', () => {
    fc.assert(
      fc.property(queryTextArbitrary, (text) => {
        const { ast } = parseQuery(text);
        expect(canonical(formToAst(formFromQuery(text)))).toEqual(
          canonical(ast),
        );
      }),
      runs,
    );
  });

  it('is stable for any typed text', () => {
    fc.assert(
      fc.property(queryTextArbitrary, (text) => {
        const form = formFromQuery(text);
        expect(formFromQuery(formToQuery(form))).toEqual(form);
      }),
      runs,
    );
  });

  it('prints a form so that parsing it gives the form back as an ast', () => {
    fc.assert(
      fc.property(queryFormArbitrary, (form) => {
        const query = formToQuery(form);
        expect(canonical(parseQuery(query).ast)).toEqual(
          canonical(formToAst(form)),
        );
      }),
      runs,
    );
  });

  it('reaches a fixed point after one read of a printed form', () => {
    fc.assert(
      fc.property(queryFormArbitrary, (form) => {
        const read = formFromQuery(formToQuery(form));
        expect(formFromQuery(formToQuery(read))).toEqual(read);
      }),
      runs,
    );
  });

  it('gives a valid date back unchanged, except past the last day', () => {
    fc.assert(
      fc.property(edgeDay, edgeDay, (dateFrom, dateTo) => {
        const back = formFromQuery(
          formToQuery({ ...EMPTY_QUERY_FORM, dateFrom, dateTo }),
        );
        expect(back.dateFrom).toBe(dateFrom);
        expect(back.dateTo).toBe(dateTo === '9999-12-31' ? '' : dateTo);
        expect(back.words).toBe('');
      }),
      runs,
    );
  });
});
