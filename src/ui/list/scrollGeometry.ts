import { ROW_HEIGHT } from './visibleRange';

// Below Firefox's element height limit of 17,895,697 px.
export const MAX_SCROLL_HEIGHT = 15_000_000;

export interface ScrollGeometry {
  total: number;
  contentHeight: number;
  /** Full-list pixels per scrolled pixel. */
  ratio: number;
}

/** Offsets named "virtual" are in full-list pixels, `total × ROW_HEIGHT`. */
export function scrollGeometry(
  total: number,
  viewportHeight: number,
): ScrollGeometry {
  const full = total * ROW_HEIGHT;
  if (full <= MAX_SCROLL_HEIGHT) {
    return { total, contentHeight: full, ratio: 1 };
  }
  return {
    total,
    contentHeight: MAX_SCROLL_HEIGHT,
    ratio: (full - viewportHeight) / (MAX_SCROLL_HEIGHT - viewportHeight),
  };
}

export function virtualTop(
  scrollTop: number,
  geometry: ScrollGeometry,
): number {
  return scrollTop * geometry.ratio;
}

export function rowOffset(
  index: number,
  scrollTop: number,
  geometry: ScrollGeometry,
): number {
  const offset =
    index * ROW_HEIGHT - virtualTop(scrollTop, geometry) + scrollTop;
  // Whole pixels keep text sharp when the proportional mapping makes offsets fractional.
  return geometry.ratio === 1 ? offset : Math.round(offset);
}

/** Whole pixels, rounded towards the row, so the browser's own rounding never clips it. */
export function scrollTopForRow(
  index: number,
  { scrollTop, height: viewportHeight }: { scrollTop: number; height: number },
  geometry: ScrollGeometry,
): number {
  const top = virtualTop(scrollTop, geometry);
  const rowTop = index * ROW_HEIGHT;
  if (rowTop < top) return Math.floor(rowTop / geometry.ratio);
  if (rowTop + ROW_HEIGHT > top + viewportHeight) {
    const wanted = Math.ceil(
      (rowTop + ROW_HEIGHT - viewportHeight) / geometry.ratio,
    );
    return Math.min(wanted, geometry.contentHeight - viewportHeight);
  }
  return scrollTop;
}
