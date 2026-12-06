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

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

const NOTHING_VISIBLE = { start: 0, end: 0 };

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
      selection.move('next-message', 10, { start: 10, end: 20 }),
    ).resolves.toBe(13);
  });

  it('moves from the last index when the selected row is not loaded', async () => {
    const { rows } = fakeRows(idsOf(30));
    const selection = new ListSelection(rows);
    selection.select(50, 5);
    await expect(
      selection.move('next-message', 10, { start: 0, end: 30 }),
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

  it("keeps the pending move's target when a row is clicked before it loads (WP9 changes this)", async () => {
    const { rows, loads } = fakeRows(idsOf(30, 10));
    const selection = new ListSelection(rows);
    selection.select(1009, 9);
    const moved = selection.move('next-message', 10, NOTHING_VISIBLE);
    selection.select(1003, 3);

    elementAt(loads, 0).resolve({ 10: 77 });
    await expect(moved).resolves.toBe(10);
    expect(selection.id).toBe(77);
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
