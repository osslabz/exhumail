import type { SearchSort } from '../../core/query/compileQuery';

export type SortColumn = 'sender' | 'subject' | 'date';
type ColumnSort = Exclude<SearchSort, 'relevance'>;

const COLUMN_LABELS: Record<SortColumn, string> = {
  sender: 'From',
  subject: 'Subject',
  date: 'Date',
};

const SORT_LABELS: Record<ColumnSort, string> = {
  'sender-ascending': 'sort A to Z',
  'sender-descending': 'sort Z to A',
  'subject-ascending': 'sort A to Z',
  'subject-descending': 'sort Z to A',
  newest: 'sort newest first',
  oldest: 'sort oldest first',
};

/** Without ranked terms the search returns newest first whatever was asked for. */
export function effectiveSort(choice: SearchSort, ranked: boolean): SearchSort {
  return choice === 'relevance' && !ranked ? 'newest' : choice;
}

export function dateSortAfterClick(effective: SearchSort): 'newest' | 'oldest' {
  return effective === 'newest' ? 'oldest' : 'newest';
}

/** The sort a click on the column's header asks for. */
export function sortAfterHeaderClick(
  column: SortColumn,
  effective: SearchSort,
): ColumnSort {
  if (column === 'date') return dateSortAfterClick(effective);
  return effective === `${column}-ascending`
    ? `${column}-descending`
    : `${column}-ascending`;
}

/** The column's aria-sort, or undefined while the list is not sorted by it. */
export function headerSortState(
  column: SortColumn,
  effective: SearchSort,
): 'ascending' | 'descending' | undefined {
  if (column === 'date') {
    if (effective === 'newest') return 'descending';
    if (effective === 'oldest') return 'ascending';
    return undefined;
  }
  if (effective === `${column}-ascending`) return 'ascending';
  if (effective === `${column}-descending`) return 'descending';
  return undefined;
}

/** The header button's name: its visible label, then what a click does. */
export function headerActionLabel(
  column: SortColumn,
  effective: SearchSort,
): string {
  const next = sortAfterHeaderClick(column, effective);
  return `${COLUMN_LABELS[column]}, ${SORT_LABELS[next]}`;
}
