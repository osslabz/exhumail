export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Placement {
  top: number;
  left: number;
  side: 'below' | 'above';
}

export const TOOLTIP_GAP_PX = 6;
export const VIEWPORT_MARGIN_PX = 8;

export function placeTooltip(
  anchor: Box,
  tip: Size,
  viewport: Size,
): Placement {
  const below = anchor.top + anchor.height + TOOLTIP_GAP_PX;
  const above = anchor.top - TOOLTIP_GAP_PX - tip.height;
  const overflowsBottom =
    below + tip.height > viewport.height - VIEWPORT_MARGIN_PX;
  const side =
    overflowsBottom && above >= VIEWPORT_MARGIN_PX ? 'above' : 'below';

  const centered = anchor.left + anchor.width / 2 - tip.width / 2;
  const maxLeft = viewport.width - VIEWPORT_MARGIN_PX - tip.width;
  const left = Math.max(VIEWPORT_MARGIN_PX, Math.min(centered, maxLeft));

  return { top: side === 'above' ? above : below, left, side };
}
