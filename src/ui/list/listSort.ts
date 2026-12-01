import type { SearchSort } from '../../core/query/compileQuery';

/** Without ranked terms M3 returns newest first whatever was asked for. */
export function effectiveSort(choice: SearchSort, ranked: boolean): SearchSort {
  return choice === 'relevance' && !ranked ? 'newest' : choice;
}

export function dateSortAfterClick(effective: SearchSort): 'newest' | 'oldest' {
  return effective === 'newest' ? 'oldest' : 'newest';
}
