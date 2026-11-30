import { describe, expect, it } from 'vitest';
import { printQuery } from '../../../../src/core/query/printQuery';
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
