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
    expect(scrollTopForRow(5, { scrollTop: 0, height: 280 }, g)).toBe(0);
    expect(scrollTopForRow(20, { scrollTop: 0, height: 280 }, g)).toBe(308);
    expect(scrollTopForRow(3, { scrollTop: 280, height: 280 }, g)).toBe(84);
    const capped = scrollGeometry(1_000_000, 300);
    expect(
      virtualTop(
        scrollTopForRow(999_999, { scrollTop: 0, height: 300 }, capped),
        capped,
      ),
    ).toBeCloseTo(28_000_000 - 300, 3);
  });

  it('caps exactly where the full height passes the limit', () => {
    const below = scrollGeometry(535_714, 300);
    expect(below).toEqual({
      total: 535_714,
      contentHeight: 14_999_992,
      ratio: 1,
    });
    const above = scrollGeometry(535_715, 300);
    expect(above.contentHeight).toBe(MAX_SCROLL_HEIGHT);
    expect(above.ratio).toBeGreaterThan(1);
    expect(virtualTop(MAX_SCROLL_HEIGHT - 300, above)).toBeCloseTo(
      535_715 * ROW_HEIGHT - 300,
      3,
    );
  });

  it('rounds row offsets to whole pixels when capped', () => {
    const g = scrollGeometry(1_000_000, 300);
    const offset = rowOffset(500_000, 7_000_001, g);
    expect(Number.isInteger(offset)).toBe(true);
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

    it('puts the last row at the bottom edge at the maximum scroll position', () => {
      fc.assert(
        fc.property(geometryInput, ({ total, viewport }) => {
          const g = scrollGeometry(total, viewport);
          fc.pre(g.contentHeight >= viewport);
          const maxScrollTop = g.contentHeight - viewport;
          expect(virtualTop(maxScrollTop, g)).toBeCloseTo(
            total * ROW_HEIGHT - viewport,
            3,
          );
          const bottom = rowOffset(total - 1, maxScrollTop, g) + ROW_HEIGHT;
          expect(Math.abs(bottom - g.contentHeight)).toBeLessThanOrEqual(0.5);
        }),
        runs,
      );
    });

    it('keeps a row fully visible after scrolling it into view', () => {
      fc.assert(
        fc.property(
          geometryInput,
          fc.double({ min: 0, max: 1, noNaN: true }),
          fc.double({ min: 0, max: 1, noNaN: true }),
          ({ total, viewport }, rowFraction, scrollFraction) => {
            const g = scrollGeometry(total, viewport);
            fc.pre(g.contentHeight > viewport);
            const index = Math.min(total - 1, Math.floor(rowFraction * total));
            const scrollTop = Math.floor(
              scrollFraction * (g.contentHeight - viewport),
            );
            const next = scrollTopForRow(
              index,
              { scrollTop, height: viewport },
              g,
            );
            expect(Number.isInteger(next)).toBe(true);
            const top = rowOffset(index, next, g) - next;
            expect(top).toBeGreaterThanOrEqual(0);
            expect(top + ROW_HEIGHT).toBeLessThanOrEqual(viewport);
          },
        ),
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
            const next = scrollTopForRow(
              index,
              { scrollTop, height: viewport },
              g,
            );
            const top = virtualTop(next, g);
            expect(index * ROW_HEIGHT).toBeGreaterThanOrEqual(top - 1e-3);
            expect(index * ROW_HEIGHT + ROW_HEIGHT).toBeLessThanOrEqual(
              top + viewport + 1e-3,
            );
            expect(
              scrollTopForRow(index, { scrollTop: next, height: viewport }, g),
            ).toBeCloseTo(next, 3);
          },
        ),
        runs,
      );
    });
  });
});
