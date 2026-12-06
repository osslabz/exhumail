import fc from 'fast-check';
import {
  daysInMonth,
  type Atom,
  type QueryAst,
  type SubstringField,
  type Term,
} from '../../../../src/core/query/ast';

// Values that sit on the printer's quoting rules, which random strings rarely hit.
const trickyValue = fc.constantFrom(
  'OR',
  'or',
  '-x',
  'from:x',
  'IS:unread',
  'FROM:x',
  'in:x',
  'a*',
  '*',
  '-',
  'a b',
  '(a',
  'a)',
);

const value = fc
  .oneof(
    trickyValue,
    fc.string({ unit: 'binary', minLength: 1, maxLength: 12 }),
  )
  .filter((s) => !s.includes('"'));

const textAtom: fc.Arbitrary<Atom> = fc.record({
  kind: fc.constant('text' as const),
  field: fc.constantFrom('any' as const, 'subject' as const),
  value,
  prefix: fc.boolean(),
});

const substringAtom: fc.Arbitrary<Atom> = fc.record({
  kind: fc.constant('substring' as const),
  field: fc.constantFrom<SubstringField[]>('from', 'to', 'cc', 'folder'),
  value,
});

const flagAtom: fc.Arbitrary<Atom> = fc.record({
  kind: fc.constant('flag' as const),
  flag: fc.constantFrom(
    'attachment' as const,
    'unread' as const,
    'flagged' as const,
    'deleted' as const,
  ),
});

const dateAtom: fc.Arbitrary<Atom> = fc
  .record({
    bound: fc.constantFrom('before' as const, 'after' as const),
    year: fc.integer({ min: 1000, max: 9999 }),
    month: fc.option(fc.integer({ min: 1, max: 12 }), { nil: undefined }),
    dayFraction: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), {
      nil: undefined,
    }),
  })
  .map(({ bound, year, month, dayFraction }) => {
    const atom: Atom = { kind: 'date', bound, year };
    if (month === undefined) return atom;
    atom.month = month;
    if (dayFraction !== undefined) {
      atom.day = 1 + Math.floor(dayFraction * (daysInMonth(year, month) - 1));
    }
    return atom;
  });

const term: fc.Arbitrary<Term> = fc.record({
  negated: fc.boolean(),
  atom: fc.oneof(textAtom, substringAtom, flagAtom, dateAtom),
});

export const queryAstArbitrary: fc.Arbitrary<QueryAst> = fc.record({
  clauses: fc.array(fc.array(term, { minLength: 1, maxLength: 3 }), {
    minLength: 1,
    maxLength: 4,
  }),
});

const queryPiece = fc.oneof(
  fc.constantFrom(
    'OR',
    '-',
    '"',
    '*',
    ':',
    'from:',
    'IS:',
    'before:2020-02-30',
    'after:2024',
    'subject:"x',
    ' ',
    ' ',
    'a',
    'ü',
    'Büro',
    '(',
    ')',
  ),
  fc.string({ unit: 'binary', maxLength: 8 }),
);

export const queryTextArbitrary: fc.Arbitrary<string> = fc
  .array(queryPiece, { maxLength: 20 })
  .map((pieces) => pieces.join(''));
