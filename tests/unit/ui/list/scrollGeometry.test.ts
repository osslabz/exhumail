import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_SCROLL_HEIGHT,
  rowOffset,
  scrollGeometry,
  scrollTopForRow,
  virtualTop,
} from '../../../../src/ui/list/scrollGeometry.ts';
import {
  ROW_HEIGHT,
  visibleRange,
} from '../../../../src/ui/list/visibleRange.ts';

// A fixed seed keeps CI deterministic; a counterexample reproduces on every run.
const runs = { numRuns: 300, seed: 20261130 };

describe('scrollGeometry', () => {
  it('keeps the full height for lists under the cap', () => {
    const g = scrollGeometry(1000, 280);
    expect(g).toEqual({ total: 1000, contentHeight: 28_000, ratio: 1 });
    expect(rowOffset(5, 140, g)).toBe(140);
  });

  it('caps the content height and maps the scroll position', () => {
    const g = scrollGeometry(1_000_000, 300);
    expect(g.contentHeight).toBe(15_000_000);
    expect(g.ratio).toBe((28_000_000 - 300) / (15_000_000 - 300));
    const lastScrollTop = 15_000_000 - 300;
    expect(virtualTop(lastScrollTop, g)).toBeCloseTo(28_000_000 - 300, 3);
    expect(visibleRange(virtualTop(lastScrollTop, g), 300, 1_000_000).end).toBe(
      1_000_000,
    );
    expect(rowOffset(999_999, lastScrollTop, g)).toBeCloseTo(
      lastScrollTop + 272,
      3,
    );
  });

  it('scrolls a row into view only when needed', () => {
    const g = scrollGeometry(1000, 280);
    expect(scrollTopForRow(5, 0, 280, g)).toBe(0);
    expect(scrollTopForRow(20, 0, 280, g)).toBe(308);
    expect(scrollTopForRow(3, 280, 280, g)).toBe(84);
    const capped = scrollGeometry(1_000_000, 300);
    expect(
      virtualTop(scrollTopForRow(999_999, 0, 300, capped), capped),
    ).toBeCloseTo(28_000_000 - 300, 3);
  });

  it('handles an empty list', () => {
    expect(scrollGeometry(0, 300)).toEqual({
      total: 0,
      contentHeight: 0,
      ratio: 1,
    });
  });

  describe('properties', () => {
    const geometryInput = fc.record({
      total: fc.integer({ min: 1, max: 5_000_000 }),
      viewport: fc.integer({ min: ROW_HEIGHT, max: 3000 }),
    });

    it('never exceeds the cap', () => {
      fc.assert(
        fc.property(geometryInput, ({ total, viewport }) => {
          expect(
            scrollGeometry(total, viewport).contentHeight,
          ).toBeLessThanOrEqual(MAX_SCROLL_HEIGHT);
        }),
        runs,
      );
    });

    it('reaches the first row at the top and the last row at the bottom', () => {
      fc.assert(
        fc.property(geometryInput, ({ total, viewport }) => {
          const g = scrollGeometry(total, viewport);
          const maxScrollTop = Math.max(0, g.contentHeight - viewport);
          expect(visibleRange(virtualTop(0, g), viewport, total).start).toBe(0);
          expect(
            visibleRange(virtualTop(maxScrollTop, g), viewport, total).end,
          ).toBe(total);
        }),
        runs,
      );
    });

    it('brings any row into view and leaves a visible row alone', () => {
      fc.assert(
        fc.property(
          geometryInput,
          fc.double({ min: 0, max: 1, noNaN: true }),
          fc.double({ min: 0, max: 1, noNaN: true }),
          ({ total, viewport }, rowFraction, scrollFraction) => {
            const g = scrollGeometry(total, viewport);
            fc.pre(g.contentHeight > viewport);
            const index = Math.min(total - 1, Math.floor(rowFraction * total));
            const scrollTop = scrollFraction * (g.contentHeight - viewport);
            const next = scrollTopForRow(index, scrollTop, viewport, g);
            const top = virtualTop(next, g);
            expect(index * ROW_HEIGHT).toBeGreaterThanOrEqual(top - 1e-3);
            expect(index * ROW_HEIGHT + ROW_HEIGHT).toBeLessThanOrEqual(
              top + viewport + 1e-3,
            );
            expect(scrollTopForRow(index, next, viewport, g)).toBeCloseTo(
              next,
              3,
            );
          },
        ),
        runs,
      );
    });
  });
});
