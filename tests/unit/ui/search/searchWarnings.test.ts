import { describe, expect, it } from 'vitest';
import type { QueryWarningKind } from '../../../../src/core/query/ast.ts';
import {
  describeQueryWarning,
  SEARCH_DEBOUNCE_MS,
} from '../../../../src/ui/search/searchWarnings.ts';

describe('search warnings', () => {
  it('describes each warning kind', () => {
    const labels: Record<QueryWarningKind, string> = {
      'unterminated-quote': 'Missing closing quote',
      'empty-term': 'Empty term',
      'empty-value': 'Operator without a value',
      'dangling-or': 'OR without a term',
      'invalid-date': 'Not a date',
      'invalid-value': 'Unknown value',
    };
    for (const [kind, label] of Object.entries(labels)) {
      expect(
        describeQueryWarning({ kind: kind as QueryWarningKind, token: 'x' }),
      ).toBe(`${label}: x`);
    }
    expect(
      describeQueryWarning({ kind: 'invalid-value', token: 'is:foo' }),
    ).toBe('Unknown value: is:foo');
  });

  it('debounces for 200 ms', () => {
    expect(SEARCH_DEBOUNCE_MS).toBe(200);
  });
});
