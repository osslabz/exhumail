import { describe, expect, it, vi } from 'vitest';
import { elementAt } from '../../../../src/core/indexedAccess.ts';
import type { QueryWarning } from '../../../../src/core/query/ast.ts';
import type { SearchResponse } from '../../../../src/core/query/searchMessages.ts';
import {
  type ListFilter,
  MAX_CACHED_PAGES,
  MessageListModel,
  PAGE_SIZE,
  type PageRequest,
} from '../../../../src/ui/list/messageListModel.ts';
import {
  WORKER_STOPPED,
  WorkerFailedError,
} from '../../../../src/ui/workerConnection.ts';
import { rowWith } from '../../helpers/messageRow.ts';

const filterOf = (overrides: Partial<ListFilter> = {}): ListFilter => ({
  query: '',
  folderPath: null,
  includeDeleted: false,
  sort: 'newest',
  ...overrides,
});

interface PendingFetch {
  filter: ListFilter;
  offset: number;
  limit: number;
  withTotal: boolean;
  resolve(response?: Partial<SearchResponse>): void;
  reject(error: unknown): void;
}

/** Fetcher whose calls the test settles by hand; `idBase` tells filters apart. */
function deferredFetcher(totalHits = 1000) {
  const calls: PendingFetch[] = [];
  const fetchPage = (
    filter: ListFilter,
    { offset, limit, withTotal }: PageRequest,
  ) =>
    new Promise<SearchResponse>((resolve, reject) => {
      const idBase = filter.query === 'b' ? 100_000 : 0;
      calls.push({
        filter,
        offset,
        limit,
        withTotal,
        resolve: (overrides = {}) => {
          const rows = Array.from(
            { length: Math.max(0, Math.min(limit, totalHits - offset)) },
            (_, i) => rowWith(idBase + offset + i),
          );
          resolve({
            rows,
            warnings: [],
            ...(withTotal && { total: totalHits, hiddenDeleted: 3 }),
            ...overrides,
          });
        },
        reject,
      });
    });
  return { calls, fetchPage };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('MessageListModel', () => {
  it('loads the pages covering the visible range', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const done = model.setFilter(filterOf(), { start: 0, end: 150 });
    expect(calls.map((c) => [c.offset, c.limit])).toEqual([
      [0, PAGE_SIZE],
      [PAGE_SIZE, PAGE_SIZE],
    ]);
    calls.forEach((c) => c.resolve());
    await done;
    expect(model.rowAt(120)?.id).toBe(120);
    expect(model.rowAt(0)?.id).toBe(0);
    expect(model.rowAt(200)).toBeUndefined();
  });

  it('fetches page 0 for an empty visible range to learn the total', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const done = model.setFilter(filterOf(), { start: 0, end: 0 });
    expect(calls.map((c) => [c.offset, c.withTotal])).toEqual([[0, true]]);
    elementAt(calls, 0).resolve();
    await done;
    expect(model.total).toBe(1000);
  });

  it('fetches each page once while it is in flight', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const first = model.setFilter(filterOf(), { start: 0, end: 50 });
    elementAt(calls, 0).resolve();
    await first;
    const a = model.load({ start: 90, end: 150 });
    const b = model.load({ start: 100, end: 150 });
    expect(calls).toHaveLength(2);
    elementAt(calls, 1).resolve();
    await Promise.all([a, b]);
    await model.load({ start: 100, end: 150 });
    expect(calls).toHaveLength(2);
  });

  it('passes the filter to the fetcher', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const filter = filterOf({
      query: 'from:ann',
      folderPath: 'Inbox/Work',
      includeDeleted: true,
      sort: 'oldest',
    });
    const done = model.setFilter(filter, { start: 0, end: 10 });
    expect(calls[0]?.filter).toEqual(filter);
    elementAt(calls, 0).resolve();
    await done;
    expect(model.filter).toEqual(filter);
  });

  it('asks for the total once per generation', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const first = model.setFilter(filterOf(), { start: 0, end: 50 });
    expect(calls.map((c) => c.withTotal)).toEqual([true]);
    elementAt(calls, 0).resolve();
    await first;
    expect([model.total, model.hiddenDeleted]).toEqual([1000, 3]);

    const second = model.load({ start: 100, end: 150 });
    expect(calls.map((c) => c.withTotal)).toEqual([true, false]);
    elementAt(calls, 1).resolve();
    await second;
    expect([model.total, model.hiddenDeleted]).toEqual([1000, 3]);

    const refreshed = model.refresh({ start: 0, end: 50 });
    expect(calls[2]?.withTotal).toBe(true);
    elementAt(calls, 2).resolve({ total: 1001, hiddenDeleted: 4 });
    await refreshed;
    expect([model.total, model.hiddenDeleted]).toEqual([1001, 4]);
  });

  it('marks only the first fetch of a multi-page range for the total', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const done = model.setFilter(filterOf(), { start: 0, end: 250 });
    expect(calls.map((c) => c.withTotal)).toEqual([true, false, false]);
    calls.forEach((c) => c.resolve());
    await done;
  });

  it('keeps the old rows until the new filter has its visible pages', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const onChange = vi.fn();
    const model = new MessageListModel(fetchPage, onChange);
    const first = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).resolve();
    await first;
    onChange.mockClear();

    const next = model.setFilter(filterOf({ query: 'b' }), {
      start: 0,
      end: 10,
    });
    expect(model.rowAt(0)?.id).toBe(0);
    expect(model.filter?.query).toBe('');
    elementAt(calls, 1).resolve();
    await next;
    expect(model.rowAt(0)?.id).toBe(100_000);
    expect(model.filter?.query).toBe('b');
    expect(onChange).toHaveBeenCalled();
  });

  it('is busy from the start of a generation until its pages swap in', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const onChange = vi.fn();
    const model = new MessageListModel(fetchPage, onChange);
    expect(model.busy).toBe(false);
    const first = model.setFilter(filterOf(), { start: 0, end: 10 });
    expect(model.busy).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
    elementAt(calls, 0).resolve();
    await first;
    expect(model.busy).toBe(false);

    const next = model.setFilter(filterOf({ query: 'b' }), {
      start: 0,
      end: 10,
    });
    expect(model.busy).toBe(true);
    expect(model.rowAt(0)?.id).toBe(0);
    elementAt(calls, 1).resolve();
    await next;
    expect(model.busy).toBe(false);
  });

  it('stays busy until the latest of several filters has answered', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const slow = model.setFilter(filterOf({ query: 'a' }), {
      start: 0,
      end: 10,
    });
    const fast = model.setFilter(filterOf({ query: 'b' }), {
      start: 0,
      end: 10,
    });
    elementAt(calls, 0).resolve();
    await slow;
    expect(model.busy).toBe(true);
    elementAt(calls, 1).resolve();
    await fast;
    expect(model.busy).toBe(false);
  });

  describe('searching', () => {
    const visible = { start: 0, end: 10 };

    it('is true only while a different filter is pending', async () => {
      const { calls, fetchPage } = deferredFetcher();
      const model = new MessageListModel(fetchPage, () => {});
      const first = model.setFilter(filterOf(), visible);
      expect(model.searching).toBe(false);
      elementAt(calls, 0).resolve();
      await first;

      const next = model.setFilter(filterOf({ query: 'b' }), visible);
      expect(model.searching).toBe(true);
      elementAt(calls, 1).resolve();
      await next;
      expect(model.searching).toBe(false);
    });

    it.each([
      ['folder', { folderPath: 'Inbox' }],
      ['deleted switch', { includeDeleted: true }],
      ['sort', { sort: 'oldest' as const }],
    ])('is true for a changed %s', async (_name, change) => {
      const { calls, fetchPage } = deferredFetcher();
      const model = new MessageListModel(fetchPage, () => {});
      const first = model.setFilter(filterOf(), visible);
      elementAt(calls, 0).resolve();
      await first;

      void model.setFilter(filterOf(change), visible);
      expect(model.searching).toBe(true);
    });

    it('stays false while the same filter refreshes', async () => {
      const { calls, fetchPage } = deferredFetcher();
      const model = new MessageListModel(fetchPage, () => {});
      const first = model.setFilter(filterOf(), visible);
      elementAt(calls, 0).resolve();
      await first;

      const refresh = model.refresh(visible);
      expect(model.busy).toBe(true);
      expect(model.searching).toBe(false);
      elementAt(calls, 1).resolve();
      await refresh;
    });

    it('stays true while a refresh waits for a pending search', async () => {
      const { calls, fetchPage } = deferredFetcher();
      const model = new MessageListModel(fetchPage, () => {});
      const first = model.setFilter(filterOf(), visible);
      elementAt(calls, 0).resolve();
      await first;

      void model.setFilter(filterOf({ query: 'b' }), visible);
      void model.refresh(visible);
      expect(model.searching).toBe(true);
      expect(calls).toHaveLength(2);
    });

    it('is false after the search failed', async () => {
      const { calls, fetchPage } = deferredFetcher();
      const model = new MessageListModel(fetchPage, () => {});
      const first = model.setFilter(filterOf(), visible);
      elementAt(calls, 0).resolve();
      await first;

      const failing = model.setFilter(filterOf({ query: 'b' }), visible);
      elementAt(calls, 1).reject(new Error('boom'));
      await failing;
      expect(model.searching).toBe(false);
    });
  });

  it('is not busy after a generation failed', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const failing = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).reject(new Error('boom'));
    await failing;
    expect(model.busy).toBe(false);
  });

  it('shows the failure and is not busy once its worker stopped', async () => {
    const model = new MessageListModel(
      () => Promise.reject(new WorkerFailedError(WORKER_STOPPED)),
      () => {},
    );

    await model.setFilter(filterOf(), { start: 0, end: 10 });

    expect(model.error).toEqual({
      kind: 'failed',
      detail: WORKER_STOPPED,
    });
    expect(model.busy).toBe(false);
  });

  it('ignores responses of a superseded filter', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const warning: QueryWarning = { kind: 'empty-term', token: 'x' };
    const slow = model.setFilter(filterOf({ query: 'a' }), {
      start: 0,
      end: 10,
    });
    const fast = model.setFilter(filterOf({ query: 'b' }), {
      start: 0,
      end: 10,
    });
    elementAt(calls, 1).resolve({ total: 7, warnings: [] });
    await fast;
    elementAt(calls, 0).resolve({ total: 999, warnings: [warning] });
    await slow;
    expect(model.rowAt(0)?.id).toBe(100_000);
    expect(model.total).toBe(7);
    expect(model.warnings).toEqual([]);
    expect(model.filter?.query).toBe('b');
  });

  it('keeps the warnings of the first fetch of the generation', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const warning: QueryWarning = { kind: 'empty-term', token: 'x' };
    const done = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).resolve({ warnings: [warning] });
    await done;
    expect(model.warnings).toEqual([warning]);
  });

  it('refresh refetches the visible pages with the same filter', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const filter = filterOf({ query: 'b', sort: 'oldest' });
    const first = model.setFilter(filter, { start: 0, end: 150 });
    calls.forEach((c) => c.resolve());
    await first;
    const refreshed = model.refresh({ start: 100, end: 150 });
    expect(calls).toHaveLength(3);
    expect(calls[2]?.offset).toBe(100);
    expect(calls[2]?.filter).toEqual(filter);
    elementAt(calls, 2).resolve();
    await refreshed;
    expect(model.rowAt(100)?.id).toBe(100_100);
  });

  it('refresh without a filter does nothing', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    await model.refresh({ start: 0, end: 10 });
    expect(calls).toHaveLength(0);
  });

  it('does not fetch pages beyond the known total', async () => {
    const { calls, fetchPage } = deferredFetcher(120);
    const model = new MessageListModel(fetchPage, () => {});
    const first = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).resolve();
    await first;
    const loading = model.load({ start: 100, end: 400 });
    expect(calls.map((c) => c.offset)).toEqual([0, 100]);
    elementAt(calls, 1).resolve();
    await loading;
    expect(model.rowAt(119)?.id).toBe(119);
    expect(model.rowAt(120)).toBeUndefined();
  });

  it('evicts the farthest pages beyond the cache limit', async () => {
    const { calls, fetchPage } = deferredFetcher(1_000_000);
    const model = new MessageListModel(fetchPage, () => {});
    const first = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).resolve();
    await first;
    for (let page = 1; page < 25; page++) {
      const loading = model.load({
        start: page * PAGE_SIZE,
        end: page * PAGE_SIZE + 10,
      });
      elementAt(calls, page).resolve();
      await loading;
    }
    const cached = Array.from({ length: 25 }, (_, page) =>
      model.rowAt(page * PAGE_SIZE) === undefined ? 0 : 1,
    ).reduce<number>((sum, hit) => sum + hit, 0);
    expect(cached).toBe(MAX_CACHED_PAGES);
    for (let page = 0; page < 5; page++) {
      expect(model.rowAt(page * PAGE_SIZE)).toBeUndefined();
    }
    expect(model.rowAt(24 * PAGE_SIZE)).toBeDefined();
    expect(model.rowAt(5 * PAGE_SIZE)).toBeDefined();
  });

  it('records a failed fetch as an error', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const onChange = vi.fn();
    const model = new MessageListModel(fetchPage, onChange);
    const done = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).reject(new Error('boom'));
    await done;
    expect(model.error).toEqual({ kind: 'failed', detail: 'boom' });
    expect(model.filter).toEqual(filterOf());
    expect(onChange).toHaveBeenCalled();
  });

  it('maps a too-complex failure', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, vi.fn());
    const done = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).reject(
      Object.assign(new Error('x'), { name: 'QueryTooComplexError' }),
    );
    await done;
    expect(model.error).toEqual({ kind: 'too-complex' });
  });

  it('asks for the total again after the total fetch failed', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const failed = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).reject(new Error('boom'));
    await failed;
    const retry = model.refresh({ start: 0, end: 10 });
    expect(calls[1]?.withTotal).toBe(true);
    elementAt(calls, 1).resolve();
    await retry;
    expect(model.error).toBeUndefined();
    expect(model.total).toBe(1000);
  });

  it('shows the error and no rows when the new filter fails to load', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const first = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).resolve();
    await first;
    const next = model.setFilter(filterOf({ query: 'b' }), {
      start: 0,
      end: 10,
    });
    elementAt(calls, 1).reject(new Error('boom'));
    await next;
    expect(model.error).toEqual({ kind: 'failed', detail: 'boom' });
    expect(model.filter?.query).toBe('b');
    expect(model.rowAt(0)).toBeUndefined();
  });

  it('ignores a failure of a superseded filter', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const slow = model.setFilter(filterOf({ query: 'a' }), {
      start: 0,
      end: 10,
    });
    const fast = model.setFilter(filterOf({ query: 'b' }), {
      start: 0,
      end: 10,
    });
    elementAt(calls, 1).resolve();
    await fast;
    elementAt(calls, 0).reject(new Error('late'));
    await slow;
    expect(model.error).toBeUndefined();
    expect(model.rowAt(0)?.id).toBe(100_000);
  });

  it('keeps the rows and sets the error when a refresh fails', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const first = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).resolve();
    await first;
    const refreshed = model.refresh({ start: 0, end: 10 });
    elementAt(calls, 1).reject(new Error('boom'));
    await refreshed;
    expect(model.error).toEqual({ kind: 'failed', detail: 'boom' });
    expect(model.rowAt(0)?.id).toBe(0);
    expect(model.total).toBe(1000);
  });

  it('clears the error when the next refresh succeeds', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const first = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).resolve();
    await first;
    const failed = model.refresh({ start: 0, end: 10 });
    elementAt(calls, 1).reject(new Error('boom'));
    await failed;
    const retried = model.refresh({ start: 0, end: 10 });
    elementAt(calls, 2).resolve();
    await retried;
    expect(model.error).toBeUndefined();
  });

  it('refresh during a pending filter change refreshes it once it has landed', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const first = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).resolve();
    await first;
    const changed = model.setFilter(filterOf({ query: 'b' }), {
      start: 0,
      end: 10,
    });
    const refreshed = model.refresh({ start: 0, end: 10 });
    expect(calls).toHaveLength(2);
    elementAt(calls, 1).resolve();
    await changed;
    expect(calls).toHaveLength(3);
    expect(calls[2]?.filter.query).toBe('b');
    elementAt(calls, 2).resolve();
    await refreshed;
    expect(model.filter?.query).toBe('b');
    expect(model.rowAt(0)?.id).toBe(100_000);
  });

  describe('refresh while a request is pending', () => {
    const r = { start: 0, end: 10 };

    async function loadedModel() {
      const fetcher = deferredFetcher();
      const model = new MessageListModel(fetcher.fetchPage, () => {});
      const first = model.setFilter(filterOf(), r);
      elementAt(fetcher.calls, 0).resolve();
      await first;
      return { ...fetcher, model };
    }

    it('lands a slow refresh before the next one starts', async () => {
      const { calls, model } = await loadedModel();
      const slow = model.refresh(r);
      const next = model.refresh(r);
      expect(calls).toHaveLength(2);
      elementAt(calls, 1).resolve({ total: 1001 });
      await slow;
      expect(model.total).toBe(1001);
      expect(calls).toHaveLength(3);
      elementAt(calls, 2).resolve({ total: 1002 });
      await next;
      expect(model.total).toBe(1002);
    });

    it('starts one refresh with the latest range for several waiting ones', async () => {
      const { calls, fetchPage } = deferredFetcher();
      const model = new MessageListModel(fetchPage, () => {});
      const first = model.setFilter(filterOf(), { start: 0, end: 10 });
      const a = model.refresh({ start: 0, end: 10 });
      const b = model.refresh({ start: 200, end: 210 });
      expect(calls).toHaveLength(1);
      elementAt(calls, 0).resolve();
      await first;
      expect(calls).toHaveLength(2);
      expect(calls[1]?.offset).toBe(200);
      elementAt(calls, 1).resolve();
      await Promise.all([a, b]);
      expect(model.busy).toBe(false);
    });

    it('drops a waiting refresh when the filter changes', async () => {
      const { calls, model } = await loadedModel();
      const refreshing = model.refresh(r);
      const waiting = model.refresh(r);
      const changed = model.setFilter(filterOf({ query: 'b' }), r);
      expect(calls).toHaveLength(3);
      elementAt(calls, 1).resolve();
      elementAt(calls, 2).resolve();
      await Promise.all([refreshing, waiting, changed]);
      expect(calls).toHaveLength(3);
      expect(model.filter?.query).toBe('b');
    });

    it('runs the waiting refresh after the pending one failed', async () => {
      const { calls, model } = await loadedModel();
      const failing = model.refresh(r);
      const waiting = model.refresh(r);
      elementAt(calls, 1).reject(new Error('boom'));
      await failing;
      expect(model.error).toEqual({ kind: 'failed', detail: 'boom' });
      expect(calls).toHaveLength(3);
      elementAt(calls, 2).resolve();
      await waiting;
      expect(model.error).toBeUndefined();
    });

    it('the follow-up refresh loads the range scrolled to while it waited', async () => {
      const { calls, model } = await loadedModel();
      const refreshing = model.refresh(r);
      const waiting = model.refresh(r);
      const loading = model.load({ start: 300, end: 310 });
      expect(calls).toHaveLength(3);
      elementAt(calls, 2).resolve();
      await loading;
      elementAt(calls, 1).resolve();
      await refreshing;
      expect(calls).toHaveLength(4);
      expect(calls[3]?.offset).toBe(3 * PAGE_SIZE);
      elementAt(calls, 3).resolve();
      await waiting;
      expect(calls).toHaveLength(4);
    });

    it('settles a waiting refresh when the follow-up cannot start', async () => {
      const fetcher = deferredFetcher();
      const released = new Error('Proxy has been released');
      let isReleased = false;
      const fetchPage: typeof fetcher.fetchPage = (...request) => {
        if (isReleased) throw released;
        return fetcher.fetchPage(...request);
      };
      const model = new MessageListModel(fetchPage, () => {});
      const first = model.setFilter(filterOf(), r);
      elementAt(fetcher.calls, 0).resolve();
      await first;
      const refreshing = model.refresh(r);
      const waiting = model.refresh(r);
      isReleased = true;
      elementAt(fetcher.calls, 1).resolve();
      await refreshing;
      await expect(waiting).rejects.toBe(released);
    });

    it('a refresh during the follow-up waits for it in turn', async () => {
      const { calls, model } = await loadedModel();
      const refreshing = model.refresh(r);
      const waiting = model.refresh(r);
      elementAt(calls, 1).resolve();
      await refreshing;
      expect(calls).toHaveLength(3);
      const chained = model.refresh(r);
      expect(calls).toHaveLength(3);
      elementAt(calls, 2).resolve();
      await waiting;
      expect(calls).toHaveLength(4);
      elementAt(calls, 3).resolve();
      await chained;
      expect(calls).toHaveLength(4);
      expect(model.busy).toBe(false);
    });
  });

  it('drops a late page of the replaced generation', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const first = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).resolve();
    await first;
    const late = model.load({ start: 100, end: 110 });
    const next = model.setFilter(filterOf({ query: 'b' }), {
      start: 0,
      end: 10,
    });
    elementAt(calls, 2).resolve();
    await next;
    elementAt(calls, 1).resolve();
    await late;
    expect(model.rowAt(100)).toBeUndefined();
    expect(model.rowAt(0)?.id).toBe(100_000);
  });

  it('ignores a superseded response that resolves before the new one', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const slow = model.setFilter(filterOf({ query: 'a' }), {
      start: 0,
      end: 10,
    });
    const fast = model.setFilter(filterOf({ query: 'b' }), {
      start: 0,
      end: 10,
    });
    elementAt(calls, 0).resolve({ total: 999 });
    await slow;
    expect(model.filter).toBeUndefined();
    elementAt(calls, 1).resolve({ total: 7 });
    await fast;
    expect(model.total).toBe(7);
    expect(model.rowAt(0)?.id).toBe(100_000);
  });

  it('does not retry a failed page on every load', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const first = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).resolve();
    await first;
    const failing = model.load({ start: 100, end: 110 });
    elementAt(calls, 1).reject(new Error('boom'));
    await failing;
    await model.load({ start: 100, end: 110 });
    expect(calls).toHaveLength(2);
    expect(model.error).toEqual({ kind: 'failed', detail: 'boom' });
  });

  it('retries after an explicit refresh', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const model = new MessageListModel(fetchPage, () => {});
    const first = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).resolve();
    await first;
    const failing = model.load({ start: 100, end: 110 });
    elementAt(calls, 1).reject(new Error('boom'));
    await failing;
    const refreshed = model.refresh({ start: 100, end: 110 });
    elementAt(calls, 2).resolve();
    await refreshed;
    expect(model.error).toBeUndefined();
    expect(model.rowAt(100)?.id).toBe(100);
  });

  it('notifies for every applied page', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const onChange = vi.fn();
    const model = new MessageListModel(fetchPage, onChange);
    const first = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).resolve();
    await first;
    onChange.mockClear();
    const loading = model.load({ start: 100, end: 310 });
    elementAt(calls, 1).resolve();
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(model.rowAt(100)?.id).toBe(100);
    elementAt(calls, 2).resolve();
    elementAt(calls, 3).resolve();
    await loading;
  });

  it('does not notify when a load changes nothing', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const onChange = vi.fn();
    const model = new MessageListModel(fetchPage, onChange);
    const first = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).resolve();
    await first;
    onChange.mockClear();
    await model.load({ start: 0, end: 10 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('stays quiet after dispose', async () => {
    const { calls, fetchPage } = deferredFetcher();
    const onChange = vi.fn();
    const model = new MessageListModel(fetchPage, onChange);
    const first = model.setFilter(filterOf(), { start: 0, end: 10 });
    elementAt(calls, 0).resolve();
    await first;
    const loading = model.load({ start: 100, end: 210 });
    const refreshed = model.refresh({ start: 0, end: 10 });
    const waiting = model.refresh({ start: 0, end: 10 });
    const fetched = calls.length;
    onChange.mockClear();

    model.dispose();
    calls.forEach((call) => call.resolve());
    await Promise.all([loading, refreshed, waiting]);
    await model.setFilter(filterOf({ query: 'b' }), { start: 0, end: 10 });
    await model.refresh({ start: 0, end: 10 });
    await model.load({ start: 300, end: 310 });
    await settle();

    expect(calls).toHaveLength(fetched);
    expect(onChange).not.toHaveBeenCalled();
    expect(model.rowAt(100)).toBeUndefined();
  });
});
