import { describe, expect, it } from 'vitest';
import {
  printQuery,
  printTerm,
  zeroPadded,
} from '../../../../src/core/query/printQuery';
import type { Atom, Term } from '../../../../src/core/query/ast';

const term = (atom: Atom, negated = false): Term => ({ negated, atom });
const text = (value: string, prefix = false, negated = false): Term =>
  term({ kind: 'text', field: 'any', value, prefix }, negated);

describe('printQuery', () => {
  it.each<[string, Term[][], string]>([
    [
      'quoted prefix text and negated substring',
      [
        [text('a b', true)],
        [
          term(
            { kind: 'substring', field: 'from', value: 'Bob Builder' },
            true,
          ),
        ],
      ],
      '"a b"* -from:"Bob Builder"',
    ],
    ['OR within a clause', [[text('a'), text('b')], [text('c')]], 'a OR b c'],
    [
      'partial date',
      [[term({ kind: 'date', bound: 'after', year: 2020, month: 3 })]],
      'after:2020-03',
    ],
    [
      'zero-padded full date',
      [[term({ kind: 'date', bound: 'before', year: 1000, month: 1, day: 2 })]],
      'before:1000-01-02',
    ],
    [
      'flags',
      [
        [term({ kind: 'flag', flag: 'attachment' })],
        [term({ kind: 'flag', flag: 'flagged' }, true)],
      ],
      'has:attachment -is:flagged',
    ],
    [
      'subject prefix',
      [[term({ kind: 'text', field: 'subject', value: 'x', prefix: true })]],
      'subject:x*',
    ],
    ['text that looks like a field', [[text('before:x')]], '"before:x"'],
    ['text that starts with a dash', [[text('-x')]], '"-x"'],
    ['text that looks like an alias', [[text('in:x')]], '"in:x"'],
    ['text with a parenthesis', [[text('(a')]], '"(a"'],
    ['text with a closing parenthesis', [[text(':)')]], '":)"'],
    [
      'field value with an unmatched parenthesis',
      [
        [
          term({
            kind: 'text',
            field: 'subject',
            value: '(draft',
            prefix: false,
          }),
        ],
      ],
      'subject:"(draft"',
    ],
    ['parentheses that balance', [[text('(a'), text('b)')]], '(a OR b)'],
    [
      'parentheses that balance between other terms',
      [[text('x')], [text('(a'), text('b)')], [text('y')]],
      'x (a OR b) y',
    ],
    [
      'parentheses that balance before a flag',
      [
        [text('x')],
        [text('(a'), text('b)')],
        [term({ kind: 'flag', flag: 'attachment' })],
      ],
      'x (a OR b) has:attachment',
    ],
    [
      'a parenthesis left unmatched by quoting another value',
      [[text('x)(')], [text('y)')]],
      '"x)(" "y)"',
    ],
    [
      'field value with a parenthesis',
      [[term({ kind: 'substring', field: 'folder', value: 'a)' })]],
      'folder:"a)"',
    ],
    ['negated text OR', [[text('OR', false, true)]], '-"OR"'],
    ['text ending in a star', [[text('a*', true)]], '"a*"*'],
    [
      'field value ending in a star',
      [[term({ kind: 'substring', field: 'to', value: 'a*' })]],
      'to:"a*"',
    ],
    ['text starting with an upper-case field', [[text('FROM:x')]], '"FROM:x"'],
    [
      'text starting with an upper-case flag',
      [[text('IS:unread')]],
      '"IS:unread"',
    ],
    ['bare text', [[text('re:hello')]], 're:hello'],
  ])('%s', (_name, clauses, expected) => {
    expect(printQuery({ clauses })).toBe(expected);
  });

  it('prints an empty AST as an empty string', () => {
    expect(printQuery({ clauses: [] })).toBe('');
  });
});

describe('printTerm', () => {
  it('prints a term as the query of its own', () => {
    const negatedPrefix = text('a b', true, true);
    expect(printTerm(negatedPrefix)).toBe('-"a b"*');
    expect(printTerm(negatedPrefix)).toBe(
      printQuery({ clauses: [[negatedPrefix]] }),
    );
  });
});

describe('zeroPadded', () => {
  it('pads with zeros to the width', () => {
    expect(zeroPadded(7, 4)).toBe('0007');
  });

  it('keeps a value that is already as wide or wider', () => {
    expect(zeroPadded(12, 2)).toBe('12');
    expect(zeroPadded(12345, 4)).toBe('12345');
  });
});
