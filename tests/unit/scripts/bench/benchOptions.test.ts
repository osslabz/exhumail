import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MESSAGES,
  rewritesResultsTable,
} from '../../../../scripts/bench/benchOptions';

describe('rewritesResultsTable', () => {
  it('rewrites the table after both variants at the default size', () => {
    expect(rewritesResultsTable({ messages: DEFAULT_MESSAGES })).toBe(true);
  });

  it.each([
    { messages: DEFAULT_MESSAGES, only: 'node' as const },
    { messages: DEFAULT_MESSAGES, only: 'chromium' as const },
    { messages: 1_000_000 },
    { messages: 1_000_000, only: 'chromium' as const },
  ])('leaves the table alone for %j', (options) => {
    expect(rewritesResultsTable(options)).toBe(false);
  });
});
