export const ROW_HEIGHT = 28;
export const OVERSCAN = 10;

/** `end` is exclusive. */
export interface RowRange {
  start: number;
  end: number;
}

export function visibleRange(
  scrollTop: number,
  viewportHeight: number,
  total: number,
): RowRange {
  return {
    start: Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN),
    end: Math.min(
      total,
      Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN,
    ),
  };
}
