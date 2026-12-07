import { describe, expect, it } from 'vitest';
import { parseQuery } from '../../../../src/core/query/parseQuery';
import type { Atom, QueryWarning, Term } from '../../../../src/core/query/ast';

const term = (atom: Atom, negated = false): Term => ({ negated, atom });
const t = (value: string, prefix = false, negated = false): Term =>
  term({ kind: 'text', field: 'any', value, prefix }, negated);
const subject = (value: string, prefix = false): Term =>
  term({ kind: 'text', field: 'subject', value, prefix });
const sub = (
  field: 'from' | 'to' | 'cc' | 'folder',
  value: string,
  negated = false,
): Term => term({ kind: 'substring', field, value }, negated);
const flag = (
  name: 'attachment' | 'unread' | 'flagged' | 'deleted',
  negated = false,
): Term => term({ kind: 'flag', flag: name }, negated);
const date = (
  bound: 'before' | 'after',
  year: number,
  month?: number,
  day?: number,
): Term => {
  const atom: Atom = { kind: 'date', bound, year };
  if (month !== undefined) atom.month = month;
  if (day !== undefined) atom.day = day;
  return term(atom);
};
const w = (kind: QueryWarning['kind'], token: string): QueryWarning => ({
  kind,
  token,
});

type Row = [input: string, clauses: Term[][], warnings?: QueryWarning[]];

const rows: Record<string, Row[]> = {
  'plain text': [
    ['', []],
    ['   ', []],
    ['foo bar', [[t('foo')], [t('bar')]]],
    ['"quarterly report"', [[t('quarterly report')]]],
    ['a b', [[t('a')], [t('b')]]],
  ],
  umlauts: [
    [
      'Büro "Grüße aus Köln" from:Müller*',
      [[t('Büro')], [t('Grüße aus Köln')], [sub('from', 'Müller')]],
    ],
  ],
  'prefix stars': [
    ['rech*', [[t('rech', true)]]],
    ['rech**', [[t('rech', true)]]],
    ['"a b"*', [[t('a b', true)]]],
    ['subject:rech*', [[subject('rech', true)]]],
    ['from:ali*', [[sub('from', 'ali')]]],
    ['"a"**', [[t('a', true)]]],
    ['from:"x"*', [[sub('from', 'x')]]],
  ],
  operators: [
    [
      'FROM:Alice to:"Bob Builder" cc:carol subject:report folder:archiv',
      [
        [sub('from', 'Alice')],
        [sub('to', 'Bob Builder')],
        [sub('cc', 'carol')],
        [subject('report')],
        [sub('folder', 'archiv')],
      ],
    ],
    [
      'has:attachment is:UNREAD is:flagged is:deleted',
      [
        [flag('attachment')],
        [flag('unread')],
        [flag('flagged')],
        [flag('deleted')],
      ],
    ],
    [
      'before:2020 after:2020-03 before:2020-02-29',
      [
        [date('before', 2020)],
        [date('after', 2020, 3)],
        [date('before', 2020, 2, 29)],
      ],
    ],
  ],
  negation: [
    [
      '-foo -from:x -"a b" -is:unread --foo -OR "OR"',
      [
        [t('foo', false, true)],
        [sub('from', 'x', true)],
        [t('a b', false, true)],
        [flag('unread', true)],
        [t('-foo', false, true)],
        [t('OR', false, true)],
        [t('OR')],
      ],
    ],
  ],
  OR: [
    ['a OR b c', [[t('a'), t('b')], [t('c')]]],
    ['a OR b OR c', [[t('a'), t('b'), t('c')]]],
    ['a or b', [[t('a')], [t('or')], [t('b')]]],
    ['OR* a', [[t('OR', true)], [t('a')]]],
  ],
  'unknown fields and quote splitting': [
    ['re:hello http://x.y', [[t('re:hello')], [t('http://x.y')]]],
    ['ab"cd"', [[t('ab')], [t('cd')]]],
  ],
  'degrade to text': [
    [
      'before:2023-02-30',
      [[t('before:2023-02-30')]],
      [w('invalid-date', 'before:2023-02-30')],
    ],
    [
      'before:2020-00',
      [[t('before:2020-00')]],
      [w('invalid-date', 'before:2020-00')],
    ],
    [
      'before:2020-01-00',
      [[t('before:2020-01-00')]],
      [w('invalid-date', 'before:2020-01-00')],
    ],
    [
      'after:1900-02-29',
      [[t('after:1900-02-29')]],
      [w('invalid-date', 'after:1900-02-29')],
    ],
    [
      'after:2020-1',
      [[t('after:2020-1')]],
      [w('invalid-date', 'after:2020-1')],
    ],
    ['after:2000-02-29', [[date('after', 2000, 2, 29)]]],
    ['is:foo*', [[t('is:foo')]], [w('invalid-value', 'is:foo*')]],
    [
      'before:2020-13',
      [[t('before:2020-13')]],
      [w('invalid-date', 'before:2020-13')],
    ],
    [
      'after:2021-02-29',
      [[t('after:2021-02-29')]],
      [w('invalid-date', 'after:2021-02-29')],
    ],
    ['before:20', [[t('before:20')]], [w('invalid-date', 'before:20')]],
    ['after:0999', [[t('after:0999')]], [w('invalid-date', 'after:0999')]],
    ['is:foo', [[t('is:foo')]], [w('invalid-value', 'is:foo')]],
    ['has:pdf', [[t('has:pdf')]], [w('invalid-value', 'has:pdf')]],
    ['-is:foo', [[t('is:foo', false, true)]], [w('invalid-value', '-is:foo')]],
    [
      'Before:"2020-13"',
      [[t('Before:2020-13')]],
      [w('invalid-date', 'Before:"2020-13"')],
    ],
  ],
  'drop with warning': [
    ['a OR from: b', [[t('a'), t('b')]], [w('empty-value', 'from:')]],
    [
      'a OR - OR b',
      [[t('a'), t('b')]],
      [w('empty-term', '-'), w('dangling-or', 'OR')],
    ],
    ['from:', [], [w('empty-value', 'from:')]],
    ['from:""', [], [w('empty-value', 'from:""')]],
    ['-', [], [w('empty-term', '-')]],
    ['*', [], [w('empty-term', '*')]],
    ['""', [], [w('empty-term', '""')]],
    ['"open', [[t('open')]], [w('unterminated-quote', '"open')]],
    ['foo "', [[t('foo')]], [w('unterminated-quote', '"')]],
    ['OR a', [[t('a')]], [w('dangling-or', 'OR')]],
    ['a OR', [[t('a')]], [w('dangling-or', 'OR')]],
    ['a OR OR b', [[t('a'), t('b')]], [w('dangling-or', 'OR')]],
  ],
};

describe('parseQuery', () => {
  for (const [group, groupRows] of Object.entries(rows)) {
    describe(group, () => {
      it.each(groupRows)('parses %j', (input, clauses, warnings = []) => {
        expect(parseQuery(input)).toEqual({ ast: { clauses }, warnings });
      });
    });
  }

  it('reads in: as folder:', () => {
    expect(parseQuery('in:Inbox').ast).toEqual(parseQuery('folder:Inbox').ast);
    expect(parseQuery('IN:Inbox').ast).toEqual(parseQuery('folder:Inbox').ast);
    expect(parseQuery('constructor:x __proto__:x')).toEqual({
      ast: { clauses: [[t('constructor:x')], [t('__proto__:x')]] },
      warnings: [],
    });
  });

  it('warns about an unmatched parenthesis', () => {
    const open = w('unmatched-parenthesis', '(');
    const close = w('unmatched-parenthesis', ')');
    expect(parseQuery('(a').warnings).toEqual([open]);
    expect(parseQuery('a)').warnings).toEqual([close]);
    expect(parseQuery(')a(').warnings).toEqual([close, open]);
    expect(parseQuery('subject:"(draft"').warnings).toEqual([]);
    expect(parseQuery('(a').ast).toEqual({ clauses: [[t('(a')]] });
  });

  it('warns that balanced parentheses do not group terms', () => {
    const balanced = w('balanced-parentheses', '()');
    expect(parseQuery('(a b) OR c').warnings).toEqual([balanced]);
    expect(parseQuery('x (a OR b)').warnings).toEqual([balanced]);
    expect(parseQuery('f(x)').warnings).toEqual([balanced]);
    expect(parseQuery('((a)').warnings).toEqual([
      w('unmatched-parenthesis', '('),
      balanced,
    ]);
    expect(parseQuery('subject:"(a b)"').warnings).toEqual([]);
    expect(parseQuery('(a b) OR c').ast).toEqual({
      clauses: [[t('(a')], [t('b)'), t('c')]],
    });
  });

  it('parses 50 000 terms in linear time', () => {
    const { ast } = parseQuery('a OR '.repeat(50_000));
    expect(ast.clauses).toHaveLength(1);
    expect(ast.clauses[0]).toHaveLength(50_000);
  });

  it.each(['"', ':', '-', 'OR ', 'from:"', '*', 'a"'])(
    'parses a long run of %j in linear time',
    (unit) => {
      const { ast, warnings } = parseQuery(unit.repeat(100_000));
      expect(ast.clauses.length + warnings.length).toBeGreaterThan(0);
    },
  );
});
