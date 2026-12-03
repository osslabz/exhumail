import { describe, expect, it } from 'vitest';
import { placeTooltip } from '../../../../src/ui/tooltip/placeTooltip.ts';

const viewport = { width: 1000, height: 800 };
const tip = { width: 100, height: 24 };

describe('placeTooltip', () => {
  it('centres below the anchor', () => {
    const anchor = { top: 10, left: 450, width: 100, height: 30 };

    expect(placeTooltip(anchor, tip, viewport)).toEqual({
      top: 46,
      left: 450,
      side: 'below',
    });
  });

  it('flips above when it would overflow the bottom', () => {
    const anchor = { top: 770, left: 450, width: 100, height: 20 };

    expect(placeTooltip(anchor, tip, viewport)).toEqual({
      top: 740,
      left: 450,
      side: 'above',
    });
  });

  it('stays below when neither side fits', () => {
    const anchor = { top: 10, left: 450, width: 100, height: 20 };

    expect(placeTooltip(anchor, tip, { width: 1000, height: 40 }).side).toBe(
      'below',
    );
  });

  it('clamps at the right edge', () => {
    const anchor = { top: 10, left: 968, width: 32, height: 32 };

    expect(placeTooltip(anchor, tip, viewport).left).toBe(892);
  });

  it('clamps at the left edge', () => {
    const anchor = { top: 10, left: 0, width: 20, height: 20 };

    expect(placeTooltip(anchor, tip, viewport).left).toBe(8);
  });

  it('pins to the left margin when wider than the viewport', () => {
    const anchor = { top: 10, left: 450, width: 100, height: 30 };

    expect(
      placeTooltip(anchor, { width: 1200, height: 24 }, viewport).left,
    ).toBe(8);
  });
});
