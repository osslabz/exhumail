import { describe, expect, it } from 'vitest';
import type { QueryWarningKind } from '../../../../src/core/query/ast.ts';
import { describeQueryWarning } from '../../../../src/ui/search/searchWarnings.ts';

describe('search warnings', () => {
  it('describes each warning kind', () => {
    const labels: Record<QueryWarningKind, string> = {
      'unterminated-quote': 'Missing closing quote',
      'empty-term': 'Empty term',
      'empty-value': 'Operator without a value',
      'dangling-or': 'OR without a term',
      'invalid-date': 'Not a date',
      'invalid-value': 'Unknown value',
      'unsearchable-term': 'Needs a letter, a digit or three symbols',
      'unmatched-parenthesis': 'Unmatched parenthesis',
      'balanced-parentheses': 'Parentheses do not group terms',
      'unknown-folder': 'No such folder',
    };
    for (const [kind, label] of Object.entries(labels)) {
      expect(
        describeQueryWarning({ kind: kind as QueryWarningKind, token: 'x' }),
      ).toBe(`${label}: x`);
    }
    expect(
      describeQueryWarning({ kind: 'invalid-value', token: 'is:foo' }),
    ).toBe('Unknown value: is:foo');
    expect(
      describeQueryWarning({ kind: 'unmatched-parenthesis', token: '(' }),
    ).toBe('Unmatched parenthesis: (');
    expect(
      describeQueryWarning({ kind: 'balanced-parentheses', token: '()' }),
    ).toBe('Parentheses do not group terms: ()');
    expect(
      describeQueryWarning({ kind: 'unknown-folder', token: 'nowhere' }),
    ).toBe('No such folder: nowhere');
  });
});
