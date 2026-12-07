import { describe, expect, it } from 'vitest';
import { elementAt } from '../../../../src/core/indexedAccess.ts';
import {
  ListSelection,
  type SelectableRows,
} from '../../../../src/ui/list/listSelection.ts';
import type { RowRange } from '../../../../src/ui/list/visibleRange.ts';
import { rowWith } from '../../helpers/messageRow.ts';

interface PendingLoad {
  visible: RowRange;
  /** Puts the given ids at their indices, then settles the load. */
  resolve(filled?: Record<number, number>): void;
}

/** Rows whose ids the test sets by hand; an undefined id is a row not loaded. */
function fakeRows(ids: (number | undefined)[]) {
  const loads: PendingLoad[] = [];
  const rows: SelectableRows & { ids: (number | undefined)[] } = {
    ids,
    get total() {
      return rows.ids.length;
    },
    rowAt: (index) => {
      const id = rows.ids[index];
      return id === undefined ? undefined : rowWith(id);
    },
    load: (visible) =>
      new Promise<void>((resolve) => {
        loads.push({
          visible,
          resolve: (filled = {}) => {
            Object.entries(filled).forEach(([index, id]) => {
              rows.ids[Number(index)] = id;
            });
            resolve();
          },
        });
      }),
  };
  return { rows, loads };
}

/** Ids 1000, 1001, … for the first `loaded` of `count` rows; the rest not loaded. */
const idsOf = (count: number, loaded = count) =>
  Array.from({ length: count }, (_, i) => (i < loaded ? 1000 + i : undefined));

/** Ids 1000 + index for the rows from `start` to `end`, with `placed` ids at their indices. */
const rowsFrom = (
  start: number,
  end: number,
  placed: Record<number, number> = {},
): Record<number, number> =>
  Object.fromEntries(
    Array.from({ length: end - start }, (_, i) => {
      const index = start + i;
      return [index, placed[index] ?? 1000 + index];
    }),
  );

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A viewport that shows rows from 30 on, drawn with ten rows of overscan around it. */
const BELOW_THE_TOP = { start: 20, end: 50, firstInViewport: 30 };

const NOTHING_VISIBLE = { start: 0, end: 0, firstInViewport: 0 };

describe('ListSelection', () => {
  it('starts at the first row, or at the last for last-message', async () => {
    const { rows } = fakeRows(idsOf(30));
    const first = new ListSelection(rows);
    await expect(first.move('next-message', 10, NOTHING_VISIBLE)).resolves.toBe(
      0,
    );
    expect(first.id).toBe(1000);

    const last = new ListSelection(rows);
    await expect(last.move('last-message', 10, NOTHING_VISIBLE)).resolves.toBe(
      29,
    );
    expect(last.id).toBe(1029);
  });

  it('moves from the selected row, found near where it was last seen', async () => {
    const { rows } = fakeRows(idsOf(30));
    const selection = new ListSelection(rows);
    selection.select(50, 5);
    rows.ids[7] = 50;
    await expect(
      selection.move('next-message', 10, NOTHING_VISIBLE),
    ).resolves.toBe(8);
    expect(selection.id).toBe(1008);
  });

  it('finds the selected row on screen when its index is forgotten', async () => {
    const { rows } = fakeRows(idsOf(30));
    const selection = new ListSelection(rows);
    selection.select(50, 5);
    selection.forgetIndex();
    rows.ids[12] = 50;
    await expect(
      selection.move('next-message', 10, {
        start: 10,
        end: 20,
        firstInViewport: 10,
      }),
    ).resolves.toBe(13);
  });

  it('moves from the last index when the selected row is not loaded', async () => {
    const { rows } = fakeRows(idsOf(30));
    const selection = new ListSelection(rows);
    selection.select(50, 5);
    await expect(
      selection.move('next-message', 10, {
        start: 0,
        end: 30,
        firstInViewport: 0,
      }),
    ).resolves.toBe(6);
  });

  it('loads the target row before selecting it', async () => {
    const { rows, loads } = fakeRows(idsOf(30, 10));
    const selection = new ListSelection(rows);
    selection.select(1009, 9);
    const moved = selection.move('next-message', 10, NOTHING_VISIBLE);
    expect(loads.map(({ visible }) => visible)).toEqual([
      { start: 10, end: 11 },
    ]);
    await settle();
    expect(selection.id).toBe(1009);

    elementAt(loads, 0).resolve({ 10: 77 });
    await expect(moved).resolves.toBe(10);
    expect(selection.id).toBe(77);
  });

  it('asks once more when the rows were replaced while loading', async () => {
    const { rows, loads } = fakeRows(idsOf(30, 10));
    const selection = new ListSelection(rows);
    const moved = selection.move('last-message', 10, NOTHING_VISIBLE);
    elementAt(loads, 0).resolve();
    await settle();
    expect(loads.map(({ visible }) => visible)).toEqual([
      { start: 29, end: 30 },
      { start: 29, end: 30 },
    ]);
    expect(selection.id).toBeNull();

    elementAt(loads, 1).resolve({ 29: 77 });
    await expect(moved).resolves.toBe(29);
    expect(selection.id).toBe(77);
  });

  it('selects nothing when the target row stays missing', async () => {
    const { rows, loads } = fakeRows(idsOf(30, 10));
    const selection = new ListSelection(rows);
    selection.select(1009, 9);
    const moved = selection.move('next-message', 10, NOTHING_VISIBLE);
    elementAt(loads, 0).resolve();
    await settle();
    elementAt(loads, 1).resolve();
    await expect(moved).resolves.toBeUndefined();
    expect(loads).toHaveLength(2);
    expect(selection.id).toBe(1009);
  });

  it("continues a quick second move from the first move's target", async () => {
    const { rows, loads } = fakeRows(idsOf(30, 1));
    const selection = new ListSelection(rows);
    selection.select(1000, 0);
    const first = selection.move('next-message', 10, NOTHING_VISIBLE);
    const second = selection.move('next-message', 10, NOTHING_VISIBLE);
    expect(loads.map(({ visible }) => visible)).toEqual([
      { start: 1, end: 2 },
      { start: 2, end: 3 },
    ]);

    elementAt(loads, 0).resolve({ 1: 71 });
    elementAt(loads, 1).resolve({ 2: 72 });
    await expect(first).resolves.toBeUndefined();
    await expect(second).resolves.toBe(2);
    expect(selection.id).toBe(72);
  });

  it('keeps a row clicked while a move loads', async () => {
    const { rows, loads } = fakeRows(idsOf(30, 10));
    const selection = new ListSelection(rows);
    selection.select(1009, 9);
    const moved = selection.move('next-message', 10, NOTHING_VISIBLE);
    selection.select(1003, 3);

    elementAt(loads, 0).resolve({ 10: 77 });
    await expect(moved).resolves.toBeUndefined();
    expect(selection.id).toBe(1003);
    expect(selection.index).toBe(3);
  });

  it('continues the next move from a row clicked while a move loads', async () => {
    const { rows, loads } = fakeRows(idsOf(30, 10));
    const selection = new ListSelection(rows);
    selection.select(1009, 9);
    void selection.move('next-message', 10, NOTHING_VISIBLE);
    selection.select(1003, 3);

    await expect(
      selection.move('next-message', 10, NOTHING_VISIBLE),
    ).resolves.toBe(4);
    expect(selection.id).toBe(1004);
    expect(loads).toHaveLength(1);
  });

  it('selects nothing after clear', async () => {
    const { rows, loads } = fakeRows(idsOf(30, 10));
    const selection = new ListSelection(rows);
    selection.select(5, 5);
    const moved = selection.move('last-message', 10, NOTHING_VISIBLE);
    selection.clear();
    expect(selection.id).toBeNull();
    expect(selection.index).toBeNull();

    elementAt(loads, 0).resolve({ 29: 77 });
    await expect(moved).resolves.toBeUndefined();
    expect(selection.id).toBeNull();
  });

  it('moves nowhere in an empty list', async () => {
    const { rows, loads } = fakeRows([]);
    const selection = new ListSelection(rows);
    await expect(
      selection.move('next-message', 10, NOTHING_VISIBLE),
    ).resolves.toBeUndefined();
    expect(loads).toHaveLength(0);
    expect(selection.id).toBeNull();
  });

  it('follows the selected row when the rows shift', () => {
    const { rows } = fakeRows(idsOf(30));
    const selection = new ListSelection(rows);
    selection.select(50, 10);
    rows.ids[13] = 50;
    expect(selection.followSelectedRow()).toBe(3);
    expect(selection.followSelectedRow()).toBe(0);
  });

  it('follows nothing without a known index or beyond 200 rows', () => {
    const { rows } = fakeRows(idsOf(300));
    const forgotten = new ListSelection(rows);
    forgotten.select(50, 10);
    forgotten.forgetIndex();
    rows.ids[13] = 50;
    expect(forgotten.followSelectedRow()).toBe(0);

    const far = new ListSelection(rows);
    far.select(60, 10);
    rows.ids[211] = 60;
    expect(far.followSelectedRow()).toBe(0);
    rows.ids[209] = 60;
    expect(far.followSelectedRow()).toBe(199);
  });

  it('finds the selected row after a refresh moved it off the loaded rows', async () => {
    const { rows, loads } = fakeRows(idsOf(250, 100));
    const selection = new ListSelection(rows);
    selection.select(50, 50);
    const relocated = selection.relocate();
    expect(loads.map(({ visible }) => visible)).toEqual([
      { start: 0, end: 250 },
    ]);

    elementAt(loads, 0).resolve(rowsFrom(100, 250, { 180: 50 }));
    await relocated;
    expect(selection.followSelectedRow()).toBe(130);
    expect(selection.index).toBe(180);
  });

  it('continues from the first row in the viewport when a refresh lost the selected row', async () => {
    const { rows, loads } = fakeRows(idsOf(500, 100));
    rows.ids[400] = 50;
    const selection = new ListSelection(rows);
    selection.select(50, 50);
    const relocated = selection.relocate();
    elementAt(loads, 0).resolve(rowsFrom(100, 250));
    await relocated;
    expect(loads).toHaveLength(1);
    expect(selection.index).toBeNull();
    expect(selection.id).toBe(50);

    // Rows 20 to 29 are overscan above the viewport.
    await expect(
      selection.move('next-message', 10, BELOW_THE_TOP),
    ).resolves.toBe(31);
  });

  it('starts at the top after a filter change, also when a refresh lost the row before', async () => {
    const { rows, loads } = fakeRows(idsOf(500, 100));
    const filtered = new ListSelection(rows);
    filtered.select(50, 50);
    filtered.forgetIndex();
    await expect(
      filtered.move('next-message', 10, BELOW_THE_TOP),
    ).resolves.toBe(0);

    const lostThenFiltered = new ListSelection(rows);
    lostThenFiltered.select(50, 50);
    const relocated = lostThenFiltered.relocate();
    elementAt(loads, 0).resolve(rowsFrom(100, 250));
    await relocated;
    lostThenFiltered.forgetIndex();
    await expect(
      lostThenFiltered.move('next-message', 10, BELOW_THE_TOP),
    ).resolves.toBe(0);
  });

  it('relocates without loading when the row is already loaded', async () => {
    const { rows, loads } = fakeRows(idsOf(300));
    rows.ids[53] = 50;
    const selection = new ListSelection(rows);
    selection.select(50, 50);
    await selection.relocate();
    expect(loads).toHaveLength(0);
    expect(selection.followSelectedRow()).toBe(3);
  });

  it('relocates nothing without a selection or a known index', async () => {
    const { rows, loads } = fakeRows(idsOf(300, 10));
    await new ListSelection(rows).relocate();
    const forgotten = new ListSelection(rows);
    forgotten.select(50, 50);
    forgotten.forgetIndex();
    await forgotten.relocate();
    expect(loads).toHaveLength(0);
  });

  it('keeps the index of a row selected while relocating', async () => {
    const { rows, loads } = fakeRows(idsOf(300, 100));
    const selection = new ListSelection(rows);
    selection.select(50, 50);
    const relocated = selection.relocate();
    selection.select(1003, 3);
    elementAt(loads, 0).resolve(rowsFrom(100, 250));
    await relocated;
    expect(selection.index).toBe(3);
  });

  it('knows where the selected row was last seen', async () => {
    const { rows } = fakeRows(idsOf(30));
    const selection = new ListSelection(rows);
    expect(selection.index).toBeNull();
    selection.select(50, 5);
    expect(selection.index).toBe(5);
    rows.ids[7] = 50;
    selection.followSelectedRow();
    expect(selection.index).toBe(7);
    selection.forgetIndex();
    expect(selection.index).toBeNull();
    await expect(
      selection.move('next-message', 10, NOTHING_VISIBLE),
    ).resolves.toBe(0);
    expect(selection.index).toBe(0);
  });
});
