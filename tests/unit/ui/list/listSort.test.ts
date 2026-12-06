import { describe, expect, it } from 'vitest';
import type { SearchSort } from '../../../../src/core/query/compileQuery.ts';
import {
  dateSortAfterClick,
  effectiveSort,
  headerActionLabel,
  headerSortState,
  sortAfterHeaderClick,
  type SortColumn,
} from '../../../../src/ui/list/listSort.ts';

describe('list sort', () => {
  it('falls back to newest without ranked terms', () => {
    expect(effectiveSort('relevance', false)).toBe('newest');
    expect(effectiveSort('relevance', true)).toBe('relevance');
    expect(effectiveSort('oldest', true)).toBe('oldest');
    expect(effectiveSort('oldest', false)).toBe('oldest');
    expect(effectiveSort('newest', true)).toBe('newest');
  });

  it('flips the date sort', () => {
    expect(dateSortAfterClick('newest')).toBe('oldest');
    expect(dateSortAfterClick('oldest')).toBe('newest');
    expect(dateSortAfterClick('relevance')).toBe('newest');
  });

  it.each<[SortColumn, SearchSort, SearchSort]>([
    ['sender', 'newest', 'sender-ascending'],
    ['sender', 'sender-ascending', 'sender-descending'],
    ['sender', 'sender-descending', 'sender-ascending'],
    ['subject', 'relevance', 'subject-ascending'],
    ['subject', 'sender-ascending', 'subject-ascending'],
    ['subject', 'subject-ascending', 'subject-descending'],
    ['subject', 'subject-descending', 'subject-ascending'],
    ['date', 'subject-ascending', 'newest'],
    ['date', 'newest', 'oldest'],
    ['date', 'oldest', 'newest'],
  ])(
    'a click on %s while sorted by %s sorts by %s',
    (column, effective, next) => {
      expect(sortAfterHeaderClick(column, effective)).toBe(next);
    },
  );

  it.each<[SortColumn, SearchSort, 'ascending' | 'descending' | undefined]>([
    ['date', 'newest', 'descending'],
    ['date', 'oldest', 'ascending'],
    ['sender', 'sender-ascending', 'ascending'],
    ['sender', 'sender-descending', 'descending'],
    ['subject', 'subject-ascending', 'ascending'],
    ['subject', 'subject-descending', 'descending'],
    ['subject', 'newest', undefined],
    ['sender', 'subject-ascending', undefined],
    ['date', 'relevance', undefined],
    ['date', 'sender-ascending', undefined],
  ])('the %s header while sorted by %s is %s', (column, effective, state) => {
    expect(headerSortState(column, effective)).toBe(state);
  });

  it.each<[SortColumn, SearchSort, string]>([
    ['sender', 'newest', 'From, sort A to Z'],
    ['sender', 'sender-descending', 'From, sort A to Z'],
    ['sender', 'sender-ascending', 'From, sort Z to A'],
    ['subject', 'relevance', 'Subject, sort A to Z'],
    ['subject', 'subject-descending', 'Subject, sort A to Z'],
    ['subject', 'subject-ascending', 'Subject, sort Z to A'],
    ['date', 'newest', 'Date, sort oldest first'],
    ['date', 'oldest', 'Date, sort newest first'],
    ['date', 'sender-ascending', 'Date, sort newest first'],
  ])('names the %s header while sorted by %s', (column, effective, label) => {
    expect(headerActionLabel(column, effective)).toBe(label);
  });
});
