export const ROW_HEIGHT = 28;
const OVERSCAN = 10;

/** `end` is exclusive. */
export interface RowRange {
  start: number;
  end: number;
}

/** The rows drawn around the viewport, overscan included, and the first row inside the viewport. */
export interface RenderedRows extends RowRange {
  firstInViewport: number;
}

export function visibleRange(
  scrollTop: number,
  viewportHeight: number,
  total: number,
): RenderedRows {
  const firstInViewport = Math.floor(scrollTop / ROW_HEIGHT);
  return {
    start: Math.max(0, firstInViewport - OVERSCAN),
    end: Math.min(
      total,
      Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN,
    ),
    firstInViewport,
  };
}
