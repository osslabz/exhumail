import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueryWarning } from '../../../../src/core/query/ast.ts';
import type { FolderCount } from '../../../../src/core/query/folderCounts.ts';
import type {
  MessageRow,
  SearchRequest,
  SearchResponse,
} from '../../../../src/core/query/searchMessages.ts';
import {
  ArchiveViewModel,
  type ArchiveViewWorker,
  FOLDER_KEY_DELAY_MS,
  SCROLL_LOAD_DELAY_MS,
} from '../../../../src/ui/archive/archiveViewModel.ts';
import { PAGE_SIZE } from '../../../../src/ui/list/messageListModel.ts';
import { describeMessageCount } from '../../../../src/ui/list/rowText.ts';
import { localTimeZone } from '../../../../src/ui/text/formatDate.ts';

const rowWith = (id: number): MessageRow => ({
  id,
  date: null,
  subject: `subject ${id}`,
  fromName: '',
  fromEmail: '',
  hasAttachment: false,
  isUnread: false,
  isFlagged: false,
  isDeleted: false,
  locationCount: 1,
});

interface PendingSearch {
  request: SearchRequest;
  resolve(overrides?: Partial<SearchResponse>): void;
  reject(error: unknown): void;
}

interface PendingCount {
  options: { includeDeleted: boolean };
  resolve(counts: FolderCount[]): void;
  reject(error: unknown): void;
}

/** Worker whose calls the test settles by hand; a search answers the rows of its page out of `total`. */
function fakeWorker(total = 1000) {
  const searches: PendingSearch[] = [];
  const folderCalls: PendingCount[] = [];
  const worker: ArchiveViewWorker = {
    search: (request) =>
      new Promise<SearchResponse>((resolve, reject) => {
        searches.push({
          request,
          resolve: (overrides = {}) => {
            const { offset, limit } = request;
            const rows = Array.from(
              { length: Math.max(0, Math.min(limit, total - offset)) },
              (_, i) => rowWith(offset + i),
            );
            resolve({
              rows,
              warnings: [],
              ...(request.withTotal && { total, hiddenDeleted: 0 }),
              ...overrides,
            });
          },
          reject,
        });
      }),
    listFolders: (options) =>
      new Promise<FolderCount[]>((resolve, reject) => {
        folderCalls.push({ options, resolve, reject });
      }),
  };
  return { ...worker, searches, folderCalls };
}

function modelWith() {
  const worker = fakeWorker();
  let scrolls = 0;
  const model = new ArchiveViewModel(worker, {
    scrollListToTop: () => (scrolls += 1),
  });
  return {
    model,
    worker,
    scrolledToTop: () => scrolls,
    openIndex: (): Promise<void> => {
      model.startListing();
      return Promise.resolve();
    },
  };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A model whose index is open and whose first page and counts have answered. */
async function listedModel() {
  const fixture = modelWith();
  await fixture.openIndex();
  fixture.worker.searches[0]?.resolve();
  fixture.worker.folderCalls[0]?.resolve([]);
  await settle();
  return fixture;
}

const WARNING: QueryWarning = { kind: 'unterminated-quote', token: '"abc' };

describe('ArchiveViewModel', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('lists the current filter from the top once the index is open', async () => {
    const { model, worker, scrolledToTop, openIndex } = modelWith();
    model.setQuery('alpha');
    expect(worker.searches).toHaveLength(0);

    await openIndex();

    expect(scrolledToTop()).toBe(1);
    expect(worker.searches.map(({ request }) => request)).toEqual([
      {
        query: 'alpha',
        sort: 'relevance',
        offset: 0,
        limit: PAGE_SIZE,
        includeDeleted: false,
        withTotal: true,
        folderPath: undefined,
        timeZone: localTimeZone(),
      },
    ]);
    expect(worker.folderCalls.map(({ options }) => options)).toEqual([
      { includeDeleted: false },
    ]);
  });

  it('lists nothing before the index is open', async () => {
    const { model, worker } = modelWith();
    model.setQuery('alpha');
    model.selectFolder('Inbox', false);
    model.setIncludeDeleted(true);
    await vi.advanceTimersByTimeAsync(FOLDER_KEY_DELAY_MS);
    expect(worker.searches).toHaveLength(0);
    expect(worker.folderCalls).toHaveLength(0);
    expect(model.state).toMatchObject({
      query: 'alpha',
      folderPath: 'Inbox',
      includeDeleted: true,
    });
  });

  it('applies a new query at once with the sort it implies', async () => {
    const { model, worker } = await listedModel();
    model.setQuery('alpha');
    expect(worker.searches.at(-1)?.request).toMatchObject({
      query: 'alpha',
      sort: 'relevance',
    });
    expect(model.state).toMatchObject({ sort: 'relevance', ranked: true });
    model.setQuery('');
    expect(worker.searches.at(-1)?.request).toMatchObject({
      query: '',
      sort: 'newest',
    });
    expect(model.state).toMatchObject({ sort: 'newest', ranked: false });
  });

  it('searches again only when the filter in effect changes', async () => {
    const { model, worker } = await listedModel();
    const searches = worker.searches.length;
    model.setQuery('');
    model.setSort('relevance');
    expect(worker.searches).toHaveLength(searches);
    model.setSort('oldest');
    expect(worker.searches).toHaveLength(searches + 1);
    expect(worker.searches.at(-1)?.request).toMatchObject({ sort: 'oldest' });
    expect(model.state.sort).toBe('oldest');
  });

  it('waits 100 ms before listing a folder chosen by keyboard', async () => {
    const { model, worker } = await listedModel();
    const searches = worker.searches.length;
    model.selectFolder('Inbox', true);
    expect(model.state.folderPath).toBe('Inbox');
    await vi.advanceTimersByTimeAsync(FOLDER_KEY_DELAY_MS - 1);
    expect(worker.searches).toHaveLength(searches);
    await vi.advanceTimersByTimeAsync(1);
    expect(worker.searches).toHaveLength(searches + 1);
    expect(worker.searches.at(-1)?.request).toMatchObject({
      folderPath: 'Inbox',
    });
  });

  it('lists a clicked folder at once and drops the pending keyboard one', async () => {
    const { model, worker } = await listedModel();
    const searches = worker.searches.length;
    model.selectFolder('A', true);
    model.selectFolder('B', false);
    expect(worker.searches).toHaveLength(searches + 1);
    expect(worker.searches.at(-1)?.request).toMatchObject({ folderPath: 'B' });
    await vi.advanceTimersByTimeAsync(FOLDER_KEY_DELAY_MS);
    expect(worker.searches).toHaveLength(searches + 1);
  });

  it('applies a query typed during the folder delay at once, with that folder', async () => {
    const { model, worker } = await listedModel();
    model.selectFolder('Inbox', true);
    model.setQuery('x');
    expect(worker.searches.at(-1)?.request).toMatchObject({
      query: 'x',
      folderPath: 'Inbox',
    });
    const searches = worker.searches.length;
    await vi.advanceTimersByTimeAsync(FOLDER_KEY_DELAY_MS);
    expect(worker.searches).toHaveLength(searches);
  });

  it('ignores choosing the folder already chosen', async () => {
    const { model, worker } = await listedModel();
    const searches = worker.searches.length;
    model.selectFolder('', true);
    expect(worker.searches).toHaveLength(searches);
    await vi.advanceTimersByTimeAsync(FOLDER_KEY_DELAY_MS);
    expect(worker.searches).toHaveLength(searches);
    model.setQuery('x');
    expect(worker.searches).toHaveLength(searches + 1);
  });

  it('keeps the delay of a keyboard folder chosen before the index opened', async () => {
    const { model, worker, openIndex } = modelWith();
    model.selectFolder('A', true);
    await openIndex();
    expect(worker.searches).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(FOLDER_KEY_DELAY_MS);
    expect(worker.searches.map(({ request }) => request.folderPath)).toEqual([
      'A',
    ]);
  });

  it('counts folders again when deleted messages are shown', async () => {
    const { model, worker } = await listedModel();
    model.setIncludeDeleted(true);
    expect(worker.folderCalls.at(-1)?.options).toEqual({
      includeDeleted: true,
    });
    expect(worker.searches.at(-1)?.request).toMatchObject({
      includeDeleted: true,
    });
    worker.folderCalls.at(-1)?.resolve([{ folderPath: 'Inbox', messages: 3 }]);
    await settle();
    expect(model.state.folderCounts).toEqual(new Map([['Inbox', 3]]));
  });

  it('keeps the counts of the latest request', async () => {
    const { model, worker, openIndex } = modelWith();
    await openIndex();
    model.setIncludeDeleted(true);
    const [first, second] = worker.folderCalls;
    second?.resolve([{ folderPath: 'Inbox', messages: 5 }]);
    await settle();
    first?.resolve([{ folderPath: 'Inbox', messages: 2 }]);
    await settle();
    expect(model.state.folderCounts).toEqual(new Map([['Inbox', 5]]));
  });

  it('keeps the last counts when counting fails', async () => {
    const { model, worker, openIndex } = modelWith();
    await openIndex();
    worker.folderCalls[0]?.resolve([{ folderPath: 'Inbox', messages: 2 }]);
    await settle();
    model.setIncludeDeleted(true);
    worker.folderCalls[1]?.reject(new Error('locked'));
    await settle();
    expect(model.state.folderCounts).toEqual(new Map([['Inbox', 2]]));
  });

  it('publishes the rows of each answer in a new list state', async () => {
    const { model, worker, openIndex } = modelWith();
    await openIndex();
    const before = model.state.list;
    worker.searches[0]?.resolve();
    await settle();
    expect(model.state.list.total).toBe(1000);
    expect(model.state.list.rowAt(0)?.id).toBe(0);
    expect(model.state.list).not.toBe(before);
  });

  it('keeps the list state when only the counts change', async () => {
    const { model, worker, openIndex } = modelWith();
    await openIndex();
    worker.searches[0]?.resolve();
    await settle();
    const list = model.state.list;
    worker.folderCalls[0]?.resolve([{ folderPath: 'Inbox', messages: 3 }]);
    await settle();
    expect(model.state.folderCounts).toEqual(new Map([['Inbox', 3]]));
    expect(model.state.list).toBe(list);
  });

  it('shows no count and no warnings while a different filter loads', async () => {
    const { model, worker, openIndex } = modelWith();
    await openIndex();
    worker.searches[0]?.resolve({ warnings: [WARNING] });
    await settle();
    expect(model.state.resultCount).toBe(describeMessageCount(1000));
    expect(model.state.warnings).toEqual([WARNING]);
    model.setQuery('beta');
    expect(model.state.resultCount).toBeNull();
    expect(model.state.warnings).toEqual([]);
  });

  it('publishes nothing when the rows on screen change', async () => {
    const { model } = await listedModel();
    const listener = vi.fn();
    model.subscribe(listener);
    model.showRows({ start: 300, end: 330 });
    expect(listener).not.toHaveBeenCalled();
  });

  it('loads the rows on screen 100 ms after they stop changing', async () => {
    const { model, worker } = await listedModel();
    const searches = worker.searches.length;
    model.showRows({ start: 200, end: 230 });
    await vi.advanceTimersByTimeAsync(SCROLL_LOAD_DELAY_MS / 2);
    model.showRows({ start: 300, end: 330 });
    expect(worker.searches).toHaveLength(searches);
    await vi.advanceTimersByTimeAsync(SCROLL_LOAD_DELAY_MS - 1);
    expect(worker.searches).toHaveLength(searches);
    await vi.advanceTimersByTimeAsync(1);
    expect(
      worker.searches.slice(searches).map(({ request }) => request),
    ).toEqual([expect.objectContaining({ offset: 300, withTotal: false })]);
  });

  it('refreshes the rows on screen', async () => {
    const { model, worker } = await listedModel();
    const searches = worker.searches.length;
    model.showRows({ start: 210, end: 240 });
    void model.refreshList();
    expect(
      worker.searches.slice(searches).map(({ request }) => request),
    ).toEqual([
      expect.objectContaining({ offset: 2 * PAGE_SIZE, withTotal: true }),
    ]);
  });

  it('changes nothing after dispose', async () => {
    const { model, worker, openIndex } = modelWith();
    await openIndex();
    model.selectFolder('Inbox', true);
    const listener = vi.fn();
    model.subscribe(listener);
    const searches = worker.searches.length;

    model.dispose();
    await vi.advanceTimersByTimeAsync(FOLDER_KEY_DELAY_MS);
    worker.searches[0]?.resolve();
    worker.folderCalls[0]?.resolve([{ folderPath: 'Inbox', messages: 3 }]);
    await settle();

    expect(worker.searches).toHaveLength(searches);
    expect(listener).not.toHaveBeenCalled();
    expect(model.state.folderCounts).toBeUndefined();
  });

  it('lists nothing when the index opens after dispose', async () => {
    const { model, worker, scrolledToTop, openIndex } = modelWith();
    model.dispose();
    await openIndex();
    expect(worker.searches).toHaveLength(0);
    expect(worker.folderCalls).toHaveLength(0);
    expect(scrolledToTop()).toBe(0);
  });

  it('stays quiet after dispose', async () => {
    const { model, worker } = await listedModel();
    void model.refreshList();
    void model.refreshList();
    model.showRows({ start: 300, end: 330 });
    const listener = vi.fn();
    model.subscribe(listener);
    const searches = worker.searches.length;
    const folderCalls = worker.folderCalls.length;
    const state = model.state;

    model.dispose();
    worker.searches.at(-1)?.resolve();
    await settle();
    await vi.advanceTimersByTimeAsync(SCROLL_LOAD_DELAY_MS);
    void model.loadRows({ start: 500, end: 530 });
    model.setQuery('x');
    model.selectFolder('Inbox', false);
    model.setIncludeDeleted(true);
    model.setSort('oldest');
    model.showRows({ start: 600, end: 630 });
    void model.reloadFolderCounts();
    await vi.advanceTimersByTimeAsync(SCROLL_LOAD_DELAY_MS);
    await settle();

    expect(worker.searches).toHaveLength(searches);
    expect(worker.folderCalls).toHaveLength(folderCalls);
    expect(listener).not.toHaveBeenCalled();
    expect(model.state).toBe(state);
  });
});
