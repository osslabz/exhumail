export type ListMove =
  | 'next-message'
  | 'previous-message'
  | 'first-message'
  | 'last-message'
  | 'page-down'
  | 'page-up';

export function moveSelection(
  current: number | null,
  move: ListMove,
  total: number,
  pageRows: number,
): number | null {
  if (total <= 0) return null;
  const last = total - 1;
  const clamp = (index: number) => Math.min(Math.max(index, 0), last);
  if (current === null) return move === 'last-message' ? last : 0;
  switch (move) {
    case 'next-message':
      return clamp(current + 1);
    case 'previous-message':
      return clamp(current - 1);
    case 'page-down':
      return clamp(current + pageRows);
    case 'page-up':
      return clamp(current - pageRows);
    case 'first-message':
      return 0;
    case 'last-message':
      return last;
  }
}
