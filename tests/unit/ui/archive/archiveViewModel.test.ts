import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MEMORY_MODE_LIMIT_BYTES,
  type ScanResult,
} from '../../../../src/core/archive/model.ts';
import type { IndexedMailbox } from '../../../../src/core/index/indexReport.ts';
import type { IndexProgress } from '../../../../src/core/index/types.ts';
import { elementAt } from '../../../../src/core/indexedAccess.ts';
import type { QueryWarning } from '../../../../src/core/query/ast.ts';
import type { FolderCount } from '../../../../src/core/query/folderCounts.ts';
import type {
  SearchRequest,
  SearchResponse,
} from '../../../../src/core/query/searchMessages.ts';
import {
  ArchiveViewModel,
  type ArchiveViewOptions,
  type ArchiveViewState,
  type ArchiveViewWorker,
  FOLDER_KEY_DELAY_MS,
  PROGRESS_INTERVAL_MS,
  SCROLL_LOAD_DELAY_MS,
} from '../../../../src/ui/archive/archiveViewModel.ts';
import { ANOTHER_RUN_REASON } from '../../../../src/ui/archive/indexLifecycle.ts';
import { READER_SELECT_DELAY_MS } from '../../../../src/ui/keyboard/shortcuts.ts';
import {
  LIST_REFRESH_MS,
  PAGE_SIZE,
} from '../../../../src/ui/list/messageListModel.ts';
import { describeMessageCount } from '../../../../src/ui/list/rowText.ts';
import { localTimeZone } from '../../../../src/ui/text/formatDate.ts';
import type {
  MessageOutcome,
  RawMessageOutcome,
} from '../../../../src/worker/api.ts';
import type {
  IndexOutcome,
  OpenIndexOutcome,
  StartIndexOptions,
} from '../../../../src/worker/indexSession.ts';
import { counts } from '../../helpers/counts.ts';
import { defined } from '../../../shared/defined.ts';
import { rowWith } from '../../helpers/messageRow.ts';
import { REFUSAL } from '../../helpers/refusedReadError.ts';

interface PendingSearch {
  archiveId: string;
  request: SearchRequest;
  resolve(overrides?: Partial<SearchResponse>): void;
  reject(error: unknown): void;
}

interface PendingCall<T> {
  archiveId: string;
  id: number;
  resolve(value: T): void;
  reject(error: unknown): void;
}

interface PendingCount {
  archiveId: string;
  options: { includeDeleted: boolean };
  resolve(counts: FolderCount[]): void;
  reject(error: unknown): void;
}

interface PendingRun {
  options: StartIndexOptions;
  onProgress(progress: IndexProgress): void;
  resolve(outcome: IndexOutcome): void;
  reject(error: Error): void;
}

const OPENED: OpenIndexOutcome = {
  kind: 'opened',
  storage: 'opfs-sahpool',
  messageCount: 0,
};

const FINISHED: IndexOutcome = {
  kind: 'finished',
  summary: {
    status: 'completed',
    mailboxes: [],
    messagesRead: 0,
    messagesAdded: 0,
    bytesRead: 0,
  },
};

const CANCELED: IndexOutcome = {
  kind: 'finished',
  summary: {
    status: 'canceled',
    mailboxes: [],
    messagesRead: 0,
    messagesAdded: 0,
    bytesRead: 0,
  },
};

const PROGRESS: IndexProgress = {
  mailbox: null,
  total: {
    mailboxesDone: 0,
    mailboxesTotal: 1,
    messages: 7,
    bytesRead: 1,
    bytesTotal: 2,
    errors: 0,
  },
  archive: {
    mailboxesDone: 0,
    mailboxesTotal: 1,
    messages: 7,
    bytesRead: 1,
    bytesTotal: 2,
  },
};

/** Worker the test settles by hand; a search answers its page out of `total`, the index opens with `openOutcome`. */
function fakeWorker(total = 1000, openOutcome: OpenIndexOutcome = OPENED) {
  const searches: PendingSearch[] = [];
  const folderCalls: PendingCount[] = [];
  const messages: PendingCall<MessageOutcome>[] = [];
  const sources: PendingCall<RawMessageOutcome>[] = [];
  const opens: Parameters<ArchiveViewWorker['openIndex']>[] = [];
  const runs: PendingRun[] = [];
  const reports: string[] = [];
  let cancels = 0;
  const report = { mailboxes: [] as IndexedMailbox[] };
  const worker: ArchiveViewWorker = {
    openIndex: (...args) => {
      opens.push(args);
      return Promise.resolve(openOutcome);
    },
    startIndex: (options, onProgress) =>
      new Promise<IndexOutcome>((resolve, reject) =>
        runs.push({ options, onProgress, resolve, reject }),
      ),
    cancelIndex: () => {
      cancels += 1;
      return Promise.resolve();
    },
    getIndexReport: (archiveId) => {
      reports.push(archiveId);
      return Promise.resolve({ mailboxes: [...report.mailboxes] });
    },
    search: (archiveId, request) =>
      new Promise<SearchResponse>((resolve, reject) => {
        searches.push({
          archiveId,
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
    listFolders: (archiveId, options) =>
      new Promise<FolderCount[]>((resolve, reject) => {
        folderCalls.push({ archiveId, options, resolve, reject });
      }),
    getMessage: (archiveId, id) =>
      new Promise((resolve, reject) =>
        messages.push({ archiveId, id, resolve, reject }),
      ),
    getRawMessage: (archiveId, id) =>
      new Promise((resolve, reject) =>
        sources.push({ archiveId, id, resolve, reject }),
      ),
  };
  return {
    ...worker,
    searches,
    folderCalls,
    messages,
    sources,
    opens,
    runs,
    reports,
    cancels: () => cancels,
    /** The sources every later report lists. */
    report,
  };
}

type ModelSetup = Partial<
  Pick<
    ArchiveViewOptions,
    'scan' | 'record' | 'storageMode' | 'storage' | 'sourceKind'
  >
> & { openOutcome?: OpenIndexOutcome };

/** An index-only archive unless the setup passes a `scan`. */
function modelWith({ openOutcome, ...options }: ModelSetup = {}) {
  const worker = fakeWorker(1000, openOutcome);
  let scrolls = 0;
  const model = new ArchiveViewModel(worker, {
    archiveId: 'mail',
    storageMode: 'opfs-sahpool',
    storage: undefined,
    ...options,
    scrollListToTop: () => (scrolls += 1),
  });
  return {
    model,
    worker,
    scrolledToTop: () => scrolls,
    openIndex: () => model.open(),
  };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Fails at the call when the newest fake call the test settles was never made. */
function newest<T>(calls: readonly T[], count: number): T {
  if (calls.length !== count) {
    throw new Error(`expected ${count} calls, got ${calls.length}`);
  }
  return elementAt(calls, count - 1);
}

/** A scanned folder of `mailboxBytes` whose tree holds an Inbox. */
const scanWith = (mailboxBytes = 0): ScanResult => ({
  rootName: 'mail',
  mailboxes: [],
  tree: {
    name: 'mail',
    path: '',
    mailboxes: [],
    children: [{ name: 'Inbox', path: 'Inbox', mailboxes: [], children: [] }],
  },
  counts: counts({ mailboxBytes }),
  unreadablePaths: [],
  unlistedPaths: [],
});

const mailboxIn = (
  folderPath: string,
  overrides: Partial<IndexedMailbox> = {},
): IndexedMailbox => ({
  path: `${folderPath}.mbox`,
  format: 'mbox',
  size: 10,
  lastModified: 0,
  folderPath,
  messages: 1,
  complete: true,
  issues: [],
  ...overrides,
});

const fakeStorage = () => ({
  persisted: () => Promise.resolve(false),
  persist: vi.fn(() => Promise.resolve(true)),
});

/** A model whose index is open and whose first page and counts have answered. */
async function listedModel(setup: ModelSetup = {}) {
  const fixture = modelWith(setup);
  await fixture.openIndex();
  elementAt(fixture.worker.searches, 0).resolve();
  elementAt(fixture.worker.folderCalls, 0).resolve([]);
  await settle();
  return fixture;
}

const rowsUpTo = (count: number) =>
  Array.from({ length: count }, (_, i) => rowWith(i));

/** A model whose run ended with `outcome` while the list showed nothing, and whose reload answered `total`. */
async function finishedRunListing(total: number, outcome = FINISHED) {
  const fixture = modelWith({ scan: scanWith() });
  await fixture.model.open();
  newest(fixture.worker.searches, 1).resolve({ rows: [], total: 0 });
  await settle();
  elementAt(fixture.worker.runs, 0).resolve(outcome);
  await settle();
  newest(fixture.worker.folderCalls, 2).resolve([]);
  await settle();
  newest(fixture.worker.searches, 2).resolve({
    rows: rowsUpTo(total),
    total,
  });
  await settle();
  return fixture;
}

const WARNING: QueryWarning = { kind: 'unterminated-quote', token: '"abc' };

const NOT_FOUND: MessageOutcome = { kind: 'not-found' };

/** A first page whose rows sit three below where the fake worker's ids put them: id 5 at index 8. */
const ROWS_SHIFTED_BY_THREE = Array.from({ length: PAGE_SIZE }, (_, i) =>
  rowWith(i < 3 ? 900 + i : i - 3),
);

/** A first page that lacks id 5: forty new messages came in above the rest. */
const ROWS_SHIFTED_BY_FORTY = Array.from({ length: PAGE_SIZE }, (_, i) =>
  rowWith(i < 40 ? 900 + i : i + 60),
);

/** The second page with id 5 at index 145. */
const ROWS_WITH_FIVE_AT_145 = Array.from({ length: PAGE_SIZE }, (_, i) =>
  rowWith(i === 45 ? 5 : 100 + i),
);

/** A viewport that shows rows from 30 on, drawn with ten rows of overscan around it. */
const BELOW_THE_TOP = { start: 20, end: 50, firstInViewport: 30 };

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
    model.selectFolder('Inbox');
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

  it('keeps the highlight words while they stay the same', () => {
    const { model } = modelWith();
    model.setQuery('alpha');
    const first = model.state.highlightTerms;
    expect(first).toEqual(['alpha']);
    model.setQuery('alpha is:unread');
    expect(model.state.highlightTerms).toBe(first);
    model.setQuery('alpha beta');
    expect(model.state.highlightTerms).toEqual(['alpha', 'beta']);
    expect(model.state.highlightTerms).not.toBe(first);
    model.setQuery('');
    expect(model.state.highlightTerms).toEqual([]);
  });

  it('keeps the first highlight words for queries without words to mark', () => {
    const { model } = modelWith();
    const initial = model.state.highlightTerms;
    model.setQuery('is:unread');
    expect(model.state.highlightTerms).toBe(initial);
    model.setQuery('-alpha');
    expect(model.state.highlightTerms).toBe(initial);
    model.setQuery('from:bob');
    expect(model.state.highlightTerms).toBe(initial);
  });

  it('marks the rows with the words of the listing they show', async () => {
    const { model, worker } = await listedModel();
    model.setQuery('alpha');
    newest(worker.searches, 2).resolve();
    await settle();
    const alpha = model.state.rowHighlightTerms;
    expect(alpha).toEqual(['alpha']);

    model.setQuery('beta');
    expect(model.state.highlightTerms).toEqual(['beta']);
    expect(model.state.rowHighlightTerms).toBe(alpha);
    model.setQuery('beta is:unread');
    expect(model.state.rowHighlightTerms).toBe(alpha);

    newest(worker.searches, 4).resolve();
    await settle();
    expect(model.state.list.filter?.query).toBe('beta is:unread');
    expect(model.state.rowHighlightTerms).toEqual(['beta']);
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
    model.selectFolder('Inbox', { viaKeyboard: true });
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
    model.selectFolder('A', { viaKeyboard: true });
    model.selectFolder('B');
    expect(worker.searches).toHaveLength(searches + 1);
    expect(worker.searches.at(-1)?.request).toMatchObject({ folderPath: 'B' });
    await vi.advanceTimersByTimeAsync(FOLDER_KEY_DELAY_MS);
    expect(worker.searches).toHaveLength(searches + 1);
  });

  it('applies a query typed during the folder delay at once, with that folder', async () => {
    const { model, worker } = await listedModel();
    model.selectFolder('Inbox', { viaKeyboard: true });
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
    model.selectFolder('', { viaKeyboard: true });
    expect(worker.searches).toHaveLength(searches);
    await vi.advanceTimersByTimeAsync(FOLDER_KEY_DELAY_MS);
    expect(worker.searches).toHaveLength(searches);
    model.setQuery('x');
    expect(worker.searches).toHaveLength(searches + 1);
  });

  it('keeps the delay of a keyboard folder chosen before the index opened', async () => {
    const { model, worker, openIndex } = modelWith();
    model.selectFolder('A', { viaKeyboard: true });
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
    newest(worker.folderCalls, 2).resolve([
      { folderPath: 'Inbox', messages: 3 },
    ]);
    await settle();
    expect(model.state.folderCounts).toEqual(new Map([['Inbox', 3]]));
  });

  it('says the counts include deleted messages only once they land', async () => {
    const { model, worker } = await listedModel();
    expect(model.state.folderCountsIncludeDeleted).toBe(false);
    model.setIncludeDeleted(true);
    expect(model.state.folderCountsIncludeDeleted).toBe(false);
    newest(worker.folderCalls, 2).resolve([]);
    await settle();
    expect(model.state.folderCountsIncludeDeleted).toBe(true);
  });

  it('says which counts it holds when counting fails', async () => {
    const { model, worker } = await listedModel();
    model.setIncludeDeleted(true);
    newest(worker.folderCalls, 2).reject(new Error('locked'));
    await settle();
    expect(model.state.folderCountsIncludeDeleted).toBe(false);
  });

  it('keeps the counts of the latest request', async () => {
    const { model, worker, openIndex } = modelWith();
    await openIndex();
    model.setIncludeDeleted(true);
    const [first, second] = worker.folderCalls;
    defined(second, 'the second folder count').resolve([
      { folderPath: 'Inbox', messages: 5 },
    ]);
    await settle();
    defined(first, 'the first folder count').resolve([
      { folderPath: 'Inbox', messages: 2 },
    ]);
    await settle();
    expect(model.state.folderCounts).toEqual(new Map([['Inbox', 5]]));
  });

  it('keeps the last counts when counting fails', async () => {
    const { model, worker, openIndex } = modelWith();
    await openIndex();
    elementAt(worker.folderCalls, 0).resolve([
      { folderPath: 'Inbox', messages: 2 },
    ]);
    await settle();
    model.setIncludeDeleted(true);
    elementAt(worker.folderCalls, 1).reject(new Error('locked'));
    await settle();
    expect(model.state.folderCounts).toEqual(new Map([['Inbox', 2]]));
  });

  it('publishes the rows of each answer in a new list state', async () => {
    const { model, worker, openIndex } = modelWith();
    await openIndex();
    const before = model.state.list;
    elementAt(worker.searches, 0).resolve();
    await settle();
    expect(model.state.list.total).toBe(1000);
    expect(model.state.list.rowAt(0)?.id).toBe(0);
    expect(model.state.list).not.toBe(before);
  });

  it('keeps the list state when only the counts change', async () => {
    const { model, worker, openIndex } = modelWith();
    await openIndex();
    elementAt(worker.searches, 0).resolve();
    await settle();
    const list = model.state.list;
    elementAt(worker.folderCalls, 0).resolve([
      { folderPath: 'Inbox', messages: 3 },
    ]);
    await settle();
    expect(model.state.folderCounts).toEqual(new Map([['Inbox', 3]]));
    expect(model.state.list).toBe(list);
  });

  it('shows no count and no warnings while a different filter loads', async () => {
    const { model, worker, openIndex } = modelWith();
    await openIndex();
    elementAt(worker.searches, 0).resolve({ warnings: [WARNING] });
    await settle();
    expect(model.state.resultCount).toBe(describeMessageCount(1000));
    expect(model.state.warnings).toEqual([WARNING]);
    model.setQuery('beta');
    expect(model.state.resultCount).toBeNull();
    expect(model.state.warnings).toEqual([]);
  });

  it('warns about a folder the archive lacks', async () => {
    const { model, worker } = await listedModel({ scan: scanWith() });
    model.setQuery('in:nowhere');
    newest(worker.searches, 2).resolve();
    await settle();
    const warnings = model.state.warnings;
    expect(warnings).toEqual([{ kind: 'unknown-folder', token: 'nowhere' }]);
    model.select(0, 0);
    expect(model.state.warnings).toBe(warnings);

    model.setQuery('in:inbox');
    expect(model.state.warnings).toEqual([]);
    newest(worker.searches, 3).resolve();
    await settle();
    expect(model.state.warnings).toEqual([]);

    model.setQuery('in:nowhere "abc');
    newest(worker.searches, 4).resolve({ warnings: [WARNING] });
    await settle();
    expect(model.state.warnings).toEqual([
      WARNING,
      { kind: 'unknown-folder', token: 'nowhere' },
    ]);
  });

  it('publishes nothing when the rows on screen change', async () => {
    const { model } = await listedModel();
    const listener = vi.fn();
    model.subscribe(listener);
    model.showRows({ start: 300, end: 330, firstInViewport: 300 });
    expect(listener).not.toHaveBeenCalled();
  });

  it('loads the rows on screen 100 ms after they stop changing', async () => {
    const { model, worker } = await listedModel();
    const searches = worker.searches.length;
    model.showRows({ start: 200, end: 230, firstInViewport: 200 });
    await vi.advanceTimersByTimeAsync(SCROLL_LOAD_DELAY_MS / 2);
    model.showRows({ start: 300, end: 330, firstInViewport: 300 });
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
    model.showRows({ start: 210, end: 240, firstInViewport: 210 });
    void model.refreshList();
    expect(
      worker.searches.slice(searches).map(({ request }) => request),
    ).toEqual([
      expect.objectContaining({ offset: 2 * PAGE_SIZE, withTotal: true }),
    ]);
  });

  it('shows the selected message in the reader 100 ms later', async () => {
    const { model, worker } = modelWith();
    model.select(7, 0);
    expect(model.state.selectedId).toBe(7);
    expect(model.reader.state.messageId).toBeNull();
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS - 1);
    expect(model.reader.state.messageId).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(model.reader.state.messageId).toBe(7);
    expect(worker.messages.map(({ id }) => id)).toEqual([7]);
  });

  it('reads only the last of quick selections', async () => {
    const { model, worker } = modelWith();
    model.select(1, 0);
    model.select(2, 1);
    model.select(3, 2);
    expect(model.state.selectedId).toBe(3);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    expect(worker.messages.map(({ id }) => id)).toEqual([3]);
  });

  it('keeps the delay running when the same message is selected again', async () => {
    const { model, worker } = modelWith();
    model.select(7, 0);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS / 2);
    model.select(7, 0);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS / 2);
    expect(model.reader.state.messageId).toBe(7);
    expect(worker.messages.map(({ id }) => id)).toEqual([7]);
  });

  it('moves the selection and returns the row to reveal', async () => {
    const { model } = await listedModel();
    await expect(model.moveSelection('next-message', 10)).resolves.toBe(0);
    expect(model.state.selectedId).toBe(model.state.list.rowAt(0)?.id);
  });

  it('reads a message clicked while a move loads', async () => {
    const { model, worker } = await listedModel();
    const moved = model.moveSelection('last-message', 10);
    model.select(5, 5);
    newest(worker.searches, 2).resolve();
    await expect(moved).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    expect(model.state.selectedId).toBe(5);
    expect(model.reader.state.messageId).toBe(5);
    expect(worker.messages.map(({ id }) => id)).toEqual([5]);
  });

  it('starts without a reader row', () => {
    const { model } = modelWith();
    expect(model.state.readerRow).toBeUndefined();
  });

  it('gives the reader the selected row as the list showed it', async () => {
    const { model } = await listedModel();
    const row = defined(model.state.list.rowAt(0), 'the first row');
    model.select(row.id, 0);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    expect(model.state.readerRow).toEqual(rowWith(0));
  });

  it('gives the reader the row a move selected', async () => {
    const { model } = await listedModel();
    await model.moveSelection('next-message', 10);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    expect(model.state.readerRow?.id).toBe(model.state.selectedId);
  });

  it('keeps the selected row for the reader while another filter lists', async () => {
    const { model, worker } = await listedModel();
    model.select(5, 5);
    model.setQuery('b');
    newest(worker.searches, 2).resolve({ rows: ROWS_SHIFTED_BY_THREE });
    await settle();
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    expect(model.state.readerRow).toEqual(rowWith(5));
  });

  it("keeps the reader's row until the reader follows the next selection", async () => {
    const { model } = await listedModel();
    model.select(0, 0);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    model.select(1, 1);
    expect(model.state.readerRow).toEqual(rowWith(0));
    expect(model.reader.state.messageId).toBe(0);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    expect(model.state.readerRow).toEqual(rowWith(1));
    expect(model.reader.state.messageId).toBe(1);
  });

  it('clears the selection and the reader when a search finds nothing', async () => {
    const { model, worker } = await listedModel();
    model.select(7, 0);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    elementAt(worker.messages, 0).resolve(NOT_FOUND);
    await settle();
    model.select(8, 1);

    model.setQuery('zzz');
    newest(worker.searches, 2).resolve({ rows: [], total: 0 });
    await settle();
    expect(model.state.selectedId).toBeNull();
    expect(model.state.readerRow).toBeUndefined();
    expect(model.reader.state.messageId).toBeNull();
    expect(model.selectedIndex()).toBeNull();

    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    expect(model.reader.state.messageId).toBeNull();
    expect(worker.messages.map(({ id }) => id)).toEqual([7]);
  });

  it('shows nothing when the reader answers after a search found nothing', async () => {
    const { model, worker } = await listedModel();
    model.select(7, 0);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    model.setQuery('zzz');
    newest(worker.searches, 2).resolve({ rows: [], total: 0 });
    await settle();
    elementAt(worker.messages, 0).resolve(NOT_FOUND);
    await settle();
    expect(model.reader.state.messageId).toBeNull();
    expect(model.reader.state.outcome).toBeUndefined();
  });

  it('clears the selection in the publish that lists nothing', async () => {
    const { model, worker } = await listedModel();
    model.select(7, 0);
    model.setQuery('zzz');
    const published: Pick<ArchiveViewState, 'list' | 'selectedId'>[] = [];
    model.subscribe(() => published.push(model.state));
    newest(worker.searches, 2).resolve({ rows: [], total: 0 });
    await settle();
    const empty = published.find(({ list }) => list.total === 0);
    expect(empty?.selectedId).toBeNull();
  });

  it('keeps the selection when a search finds messages without it', async () => {
    const { model, worker } = await listedModel();
    model.select(7, 0);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    elementAt(worker.messages, 0).resolve(NOT_FOUND);
    await settle();

    model.setQuery('b');
    newest(worker.searches, 2).resolve({
      rows: [rowWith(100), rowWith(101)],
      total: 2,
    });
    await settle();
    expect(model.state.selectedId).toBe(7);
    expect(model.reader.state.messageId).toBe(7);
  });

  it("forgets the selected row's index when the list shows another filter", async () => {
    const { model, worker } = await listedModel();
    model.select(5, 5);
    model.setQuery('b');
    newest(worker.searches, 2).resolve({ rows: ROWS_SHIFTED_BY_THREE });
    await settle();
    expect(model.state.list.rowAt(8)?.id).toBe(5);
    expect(model.followSelectedRow()).toBe(0);
  });

  it('knows no index for the selected row while another filter loads', async () => {
    const { model, worker } = await listedModel();
    model.select(5, 5);
    model.setQuery('b');
    expect(model.selectedIndex()).toBeNull();
    newest(worker.searches, 2).resolve({ rows: ROWS_SHIFTED_BY_THREE });
    await settle();
    expect(model.selectedIndex()).toBeNull();
  });

  it('follows the selected row across a refresh', async () => {
    const { model, worker } = await listedModel();
    model.select(5, 5);
    void model.refreshList();
    newest(worker.searches, 2).resolve({ rows: ROWS_SHIFTED_BY_THREE });
    await settle();
    expect(model.followSelectedRow()).toBe(3);
  });

  it('finds the selected row after a refresh while indexing', async () => {
    const { model, worker } = await listedModel();
    model.select(5, 5);
    void model.refreshList();
    newest(worker.searches, 2).resolve({ rows: ROWS_SHIFTED_BY_FORTY });
    await settle();
    expect(worker.searches.slice(2).map(({ request }) => request)).toEqual([
      expect.objectContaining({ offset: 100 }),
      expect.objectContaining({ offset: 200 }),
    ]);

    newest(worker.searches, 4).resolve();
    elementAt(worker.searches, 2).resolve({ rows: ROWS_WITH_FIVE_AT_145 });
    await settle();
    expect(model.followSelectedRow()).toBe(140);
  });

  it('starts at the first row after a filter change drops the selected row', async () => {
    const { model, worker } = await listedModel();
    model.showRows(BELOW_THE_TOP);
    model.select(5, 5);
    model.setQuery('b');
    newest(worker.searches, 2).resolve({ rows: ROWS_SHIFTED_BY_FORTY });
    await settle();
    await expect(model.moveSelection('next-message', 10)).resolves.toBe(0);
  });

  it('continues from the first row in the viewport after a refresh loses the selected row', async () => {
    const { model, worker } = await listedModel();
    model.showRows(BELOW_THE_TOP);
    model.select(5, 5);
    void model.refreshList();
    newest(worker.searches, 2).resolve({ rows: ROWS_SHIFTED_BY_FORTY });
    await settle();
    worker.searches.slice(2).forEach((page) => page.resolve());
    await settle();
    expect(model.selectedIndex()).toBeNull();

    await expect(model.moveSelection('next-message', 10)).resolves.toBe(31);
    expect(worker.searches).toHaveLength(4);
  });

  it('finds the selected row across overlapping refreshes', async () => {
    const { model, worker } = await listedModel();
    model.select(5, 5);
    void model.refreshList();
    void model.refreshList();
    // Every page answers in request order, with id 5 at 145 once the first page no longer holds it.
    for (let answered = 1; answered < worker.searches.length; answered++) {
      const page = elementAt(worker.searches, answered);
      page.resolve(
        page.request.offset === 0
          ? { rows: ROWS_SHIFTED_BY_FORTY }
          : page.request.offset === 100
            ? { rows: ROWS_WITH_FIVE_AT_145 }
            : {},
      );
      await settle();
    }
    expect(model.selectedIndex()).toBe(5);
    expect(model.followSelectedRow()).toBe(140);
  });

  it('moves from the first row in the viewport while the refresh looks for the selected row', async () => {
    const { model, worker } = await listedModel();
    model.showRows(BELOW_THE_TOP);
    model.select(5, 5);
    void model.refreshList();
    newest(worker.searches, 2).resolve({ rows: ROWS_SHIFTED_BY_FORTY });
    await settle();
    expect(worker.searches).toHaveLength(4);

    await expect(model.moveSelection('next-message', 10)).resolves.toBe(31);
  });

  it('moves from the selected row a refresh did not reload, found again near where it was', async () => {
    const { model, worker } = await listedModel();
    model.showRows({ start: 250, end: 260, firstInViewport: 250 });
    await vi.advanceTimersByTimeAsync(SCROLL_LOAD_DELAY_MS);
    newest(worker.searches, 2).resolve();
    await settle();
    model.select(250, 250);

    // Three new messages arrive at the top while only the first page is on screen.
    model.showRows({ start: 0, end: 10, firstInViewport: 0 });
    void model.refreshList();
    newest(worker.searches, 3).resolve({ rows: ROWS_SHIFTED_BY_THREE });
    await settle();
    const pages = worker.searches.slice(3);
    expect(pages.map(({ request }) => request.offset)).toEqual([
      100, 200, 300, 400,
    ]);
    pages.forEach((page) =>
      page.resolve(
        page.request.offset === 200
          ? {
              rows: Array.from({ length: PAGE_SIZE }, (_, i) =>
                rowWith(197 + i),
              ),
            }
          : {},
      ),
    );
    await settle();
    expect(model.followSelectedRow()).toBe(3);

    await expect(model.moveSelection('next-message', 10)).resolves.toBe(254);
    expect(model.state.selectedId).toBe(251);
    expect(worker.searches).toHaveLength(7);
  });

  it("hands out the selected row's index without publishing", async () => {
    const { model } = await listedModel();
    model.select(7, 3);
    const listener = vi.fn();
    model.subscribe(listener);
    expect(model.selectedIndex()).toBe(3);
    expect(listener).not.toHaveBeenCalled();
  });

  it('publishes nothing when following the selected row', async () => {
    const { model, worker } = await listedModel();
    model.select(5, 5);
    void model.refreshList();
    newest(worker.searches, 2).resolve({ rows: ROWS_SHIFTED_BY_THREE });
    await settle();
    const listener = vi.fn();
    model.subscribe(listener);
    expect(model.followSelectedRow()).toBe(3);
    expect(listener).not.toHaveBeenCalled();
  });

  it('stops the reader on dispose', async () => {
    const { model, worker } = modelWith();
    model.select(7, 0);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    model.select(8, 1);

    model.dispose();
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    elementAt(worker.messages, 0).resolve(NOT_FOUND);
    await settle();

    expect(worker.messages.map(({ id }) => id)).toEqual([7]);
    expect(model.reader.state.outcome).toBeUndefined();
  });

  it('changes nothing after dispose', async () => {
    const { model, worker, openIndex } = modelWith();
    await openIndex();
    model.selectFolder('Inbox', { viaKeyboard: true });
    const listener = vi.fn();
    model.subscribe(listener);
    const searches = worker.searches.length;

    model.dispose();
    await vi.advanceTimersByTimeAsync(FOLDER_KEY_DELAY_MS);
    elementAt(worker.searches, 0).resolve();
    elementAt(worker.folderCalls, 0).resolve([
      { folderPath: 'Inbox', messages: 3 },
    ]);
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
    const { model, worker } = await listedModel({ scan: scanWith() });
    model.select(1, 1);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    model.reader.toggleSource();
    model.setIncludeDeleted(true);
    newest(worker.searches, 2).resolve();
    await settle();
    elementAt(worker.runs, 0).onProgress(PROGRESS);
    newest(worker.searches, 3).resolve();
    await settle();
    await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL_MS);
    // Waits in the list's refresh throttle.
    elementAt(worker.runs, 0).onProgress(PROGRESS);
    model.select(3, 3);
    void model.moveSelection('last-message', 10);
    const moveSearch = newest(worker.searches, 4);
    void model.refreshList();
    void model.refreshList();
    model.showRows({ start: 300, end: 330, firstInViewport: 300 });
    const listener = vi.fn();
    model.subscribe(listener);
    const searches = worker.searches.length;
    const folderCalls = worker.folderCalls.length;
    const state = model.state;
    const readerState = model.reader.state;

    model.dispose();
    // Once another archive is open, the worker refuses what this one still has in flight.
    newest(worker.searches, 5).reject(REFUSAL);
    worker.sources.forEach((source) => source.reject(REFUSAL));
    moveSearch.resolve();
    worker.searches.forEach((search) => search.resolve());
    worker.folderCalls.forEach((call) =>
      call.resolve([{ folderPath: 'Inbox', messages: 3 }]),
    );
    worker.messages.forEach((message) => message.resolve(NOT_FOUND));
    elementAt(worker.runs, 0).onProgress(PROGRESS);
    elementAt(worker.runs, 0).resolve(FINISHED);
    await settle();
    await vi.advanceTimersByTimeAsync(SCROLL_LOAD_DELAY_MS);
    model.select(9, 9);
    void model.moveSelection('page-down', 10);
    model.followSelectedRow();
    model.setQuery('x');
    model.selectFolder('Inbox');
    model.setIncludeDeleted(false);
    model.setSort('oldest');
    model.showRows({ start: 600, end: 630, firstInViewport: 600 });
    expect(vi.getTimerCount()).toBe(0);
    model.startIndexing();
    model.confirmMemory();
    model.cancelIndexing();
    void model.open();
    await vi.advanceTimersByTimeAsync(SCROLL_LOAD_DELAY_MS);
    await vi.advanceTimersByTimeAsync(LIST_REFRESH_MS);
    await settle();

    expect(worker.searches).toHaveLength(searches);
    expect(worker.folderCalls).toHaveLength(folderCalls);
    expect(worker.messages.map(({ id }) => id)).toEqual([1]);
    expect(worker.sources.map(({ id }) => id)).toEqual([1]);
    expect(worker.runs).toHaveLength(1);
    expect(worker.cancels()).toBe(0);
    expect(worker.opens).toHaveLength(1);
    expect(listener).not.toHaveBeenCalled();
    expect(model.state).toBe(state);
    expect(model.reader.state).toBe(readerState);
    expect(vi.getTimerCount()).toBe(0);

    // A failed run leaves nothing going, so only the disposed check holds back a retry.
    const failed = modelWith({ scan: scanWith() });
    await failed.openIndex();
    elementAt(failed.worker.runs, 0).reject(new Error('boom'));
    await settle();
    failed.model.dispose();
    failed.model.startIndexing();
    await settle();
    expect(failed.worker.runs).toHaveLength(1);
  });

  it('names its archive in every read', async () => {
    const { model, worker, openIndex } = modelWith();
    await openIndex();
    model.select(7, 0);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    elementAt(worker.messages, 0).resolve(NOT_FOUND);
    await settle();

    model.reader.toggleSource();

    const reads = [
      worker.searches,
      worker.folderCalls,
      worker.messages,
      worker.sources,
    ].map((calls) => calls.map(({ archiveId }) => archiveId));
    for (const archiveIds of [...reads, worker.reports]) {
      expect(archiveIds.length).toBeGreaterThan(0);
      expect(new Set(archiveIds)).toEqual(new Set(['mail']));
    }
  });

  it('opens the index, then lists, counts and indexes', async () => {
    const { model, worker } = modelWith({ scan: scanWith() });
    await model.open();
    expect(worker.opens).toEqual([['mail', { existingOnly: false }]]);
    expect(worker.searches).toHaveLength(1);
    expect(worker.folderCalls).toHaveLength(1);
    expect(worker.runs.map(({ options }) => options)).toEqual([
      { indexInMemoryConfirmed: false },
    ]);
  });

  it('starts one run when the index opens', async () => {
    const { model, worker } = modelWith({ scan: scanWith() });
    await model.open();
    await settle();
    expect(model.state.index.state).toEqual({ kind: 'running' });
    expect(worker.runs).toHaveLength(1);
    // A second start would return early and still reload the counts and the list.
    expect(worker.folderCalls).toHaveLength(1);
    expect(worker.searches).toHaveLength(1);
  });

  it('opens an index-only archive without indexing', async () => {
    const { model, worker } = modelWith();
    await model.open();
    model.startIndexing();
    await settle();
    expect(worker.opens).toEqual([['mail', { existingOnly: true }]]);
    expect(worker.runs).toHaveLength(0);
    expect(model.state.indexOnly).toBe(true);
  });

  it('asks for the folder again to index a changed mailbox picked as files', () => {
    const { model } = modelWith({ scan: scanWith(), sourceKind: 'files' });
    expect(model.state.reindexNeedsFolder).toBe(true);
  });

  it('indexes a changed mailbox in place for a folder handle', () => {
    const handle = modelWith({ scan: scanWith(), sourceKind: 'handle' });
    expect(handle.model.state.reindexNeedsFolder).toBe(false);
    expect(modelWith().model.state.reindexNeedsFolder).toBe(false);
  });

  it('lists nothing when the index does not open', async () => {
    const { model, worker } = modelWith({
      scan: scanWith(),
      openOutcome: { kind: 'locked', reason: 'open elsewhere' },
    });
    await model.open();
    await settle();
    expect(worker.searches).toHaveLength(0);
    expect(worker.folderCalls).toHaveLength(0);
    expect(worker.runs).toHaveLength(0);
    expect(model.state.index.state).toEqual({ kind: 'locked' });
  });

  it('says the index is open only once it opened', async () => {
    const opened = modelWith();
    expect(opened.model.state.indexOpen).toBe(false);
    const opening = opened.model.open();
    expect(opened.model.state.indexOpen).toBe(false);
    await opening;
    expect(opened.model.state.indexOpen).toBe(true);

    const locked = modelWith({
      openOutcome: { kind: 'locked', reason: 'open elsewhere' },
    });
    await locked.model.open();
    expect(locked.model.state.indexOpen).toBe(false);

    const disposed = modelWith();
    const closing = disposed.model.open();
    disposed.model.dispose();
    await closing;
    expect(disposed.model.state.indexOpen).toBe(false);
  });

  it('asks to keep persistent storage when a run starts', async () => {
    const persistent = fakeStorage();
    const { model, worker } = modelWith({
      scan: scanWith(),
      storage: persistent,
    });
    await model.open();
    elementAt(worker.runs, 0).resolve(FINISHED);
    await settle();
    newest(worker.folderCalls, 2).resolve([]);
    await settle();
    model.startIndexing();
    await settle();
    expect(worker.runs).toHaveLength(2);
    expect(persistent.persist).toHaveBeenCalledTimes(1);

    const inMemory = fakeStorage();
    const memory = modelWith({
      scan: scanWith(),
      storageMode: 'memory',
      storage: inMemory,
    });
    await memory.model.open();
    await settle();
    expect(memory.worker.runs).toHaveLength(1);
    expect(inMemory.persist).not.toHaveBeenCalled();
  });

  it('holds the run for the memory warning until confirmed', async () => {
    const { model, worker } = modelWith({
      scan: scanWith(MEMORY_MODE_LIMIT_BYTES + 1),
      storageMode: 'memory',
    });
    await model.open();
    await settle();
    expect(model.state.showMemoryWarning).toBe(true);
    expect(worker.runs).toHaveLength(0);

    model.confirmMemory();
    expect(model.state.showMemoryWarning).toBe(false);
    expect(worker.runs.map(({ options }) => options)).toEqual([
      { indexInMemoryConfirmed: true },
    ]);
  });

  it('starts one run for a repeated confirmation', async () => {
    const { model, worker } = modelWith({
      scan: scanWith(MEMORY_MODE_LIMIT_BYTES + 1),
      storageMode: 'memory',
    });
    await model.open();
    model.confirmMemory();
    model.confirmMemory();
    await settle();
    expect(worker.runs).toHaveLength(1);
  });

  it('asks again when the worker wants the confirmation', async () => {
    const { model, worker } = modelWith({ scan: scanWith() });
    await model.open();
    expect(model.state.showMemoryWarning).toBe(false);
    elementAt(worker.runs, 0).resolve({
      kind: 'needs-memory-confirmation',
      mailboxBytes: 5,
    });
    await settle();
    expect(model.state.showMemoryWarning).toBe(true);

    model.confirmMemory();
    expect(model.state.showMemoryWarning).toBe(false);
    expect(worker.runs.map(({ options }) => options)).toEqual([
      { indexInMemoryConfirmed: false },
      { indexInMemoryConfirmed: true },
    ]);
  });

  it('reloads the open message, the counts and the list after a run', async () => {
    const { model, worker } = await listedModel({ scan: scanWith() });
    model.select(5, 5);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    elementAt(worker.messages, 0).resolve(NOT_FOUND);
    await settle();
    const searches = worker.searches.length;
    const folderCalls = worker.folderCalls.length;

    elementAt(worker.runs, 0).resolve(FINISHED);
    await settle();
    newest(worker.folderCalls, folderCalls + 1).resolve([]);
    await settle();

    expect(model.state.index.state).toEqual({ kind: 'complete' });
    expect(worker.messages.map(({ id }) => id)).toEqual([5, 5]);
    expect(worker.folderCalls).toHaveLength(folderCalls + 1);
    expect(worker.searches).toHaveLength(searches + 1);
  });

  it('says the index is complete only with the counts of the run', async () => {
    const { model, worker } = await listedModel({ scan: scanWith() });
    const folderCalls = worker.folderCalls.length;

    elementAt(worker.runs, 0).resolve(FINISHED);
    await settle();
    expect(model.state.index.state).toEqual({ kind: 'running' });

    newest(worker.folderCalls, folderCalls + 1).resolve([
      { folderPath: 'Inbox', messages: 3 },
    ]);
    await settle();
    expect(model.state.index.state).toEqual({ kind: 'complete' });
    expect(model.state.folderCounts).toEqual(new Map([['Inbox', 3]]));
  });

  it('reloads nothing for a run that did not start', async () => {
    const { model, worker } = await listedModel({ scan: scanWith() });
    model.select(5, 5);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    elementAt(worker.messages, 0).resolve(NOT_FOUND);
    await settle();
    const searches = worker.searches.length;
    const folderCalls = worker.folderCalls.length;

    model.startIndexing();
    await settle();

    expect(worker.runs).toHaveLength(1);
    expect(model.state.index.state).toEqual({ kind: 'running' });
    expect(worker.messages.map(({ id }) => id)).toEqual([5]);
    expect(worker.folderCalls).toHaveLength(folderCalls);
    expect(worker.searches).toHaveLength(searches);

    elementAt(worker.runs, 0).resolve(FINISHED);
    await settle();
    newest(worker.folderCalls, folderCalls + 1).resolve([]);
    await settle();

    expect(worker.messages.map(({ id }) => id)).toEqual([5, 5]);
    expect(worker.folderCalls).toHaveLength(folderCalls + 1);
    expect(worker.searches).toHaveLength(searches + 1);
  });

  it('reloads nothing when the worker asks for the memory confirmation', async () => {
    const { model, worker } = await listedModel({ scan: scanWith() });
    model.select(5, 5);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    elementAt(worker.messages, 0).resolve(NOT_FOUND);
    await settle();
    const searches = worker.searches.length;
    const folderCalls = worker.folderCalls.length;

    elementAt(worker.runs, 0).resolve({
      kind: 'needs-memory-confirmation',
      mailboxBytes: 5,
    });
    await settle();

    expect(worker.messages.map(({ id }) => id)).toEqual([5]);
    expect(worker.folderCalls).toHaveLength(folderCalls);
    expect(worker.searches).toHaveLength(searches);
  });

  it('shows a run the worker refuses as failed and reloads nothing', async () => {
    const { model, worker } = await listedModel({ scan: scanWith() });
    model.select(5, 5);
    await vi.advanceTimersByTimeAsync(READER_SELECT_DELAY_MS);
    elementAt(worker.messages, 0).resolve(NOT_FOUND);
    await settle();
    const searches = worker.searches.length;
    const folderCalls = worker.folderCalls.length;

    elementAt(worker.runs, 0).resolve({ kind: 'already-running' });
    await settle();

    expect(model.state.index.state).toEqual({
      kind: 'failed',
      reason: ANOTHER_RUN_REASON,
    });
    expect(worker.messages.map(({ id }) => id)).toEqual([5]);
    expect(worker.folderCalls).toHaveLength(folderCalls);
    expect(worker.searches).toHaveLength(searches);
  });

  it('starts a new run when a failed one is tried again', async () => {
    const { model, worker } = await listedModel({ scan: scanWith() });
    elementAt(worker.runs, 0).reject(new Error('boom'));
    await settle();
    expect(model.state.index.state.kind).toBe('failed');
    newest(worker.searches, 2).resolve();
    newest(worker.folderCalls, 2).resolve([]);
    await settle();
    const searches = worker.searches.length;
    const folderCalls = worker.folderCalls.length;

    model.startIndexing();
    model.startIndexing();
    await settle();
    expect(worker.folderCalls).toHaveLength(folderCalls);
    expect(worker.searches).toHaveLength(searches);

    elementAt(worker.runs, 1).resolve(FINISHED);
    await settle();
    newest(worker.folderCalls, folderCalls + 1).resolve([]);
    await settle();

    expect(worker.runs).toHaveLength(2);
    expect(model.state.index.state.kind).toBe('complete');
    expect(worker.folderCalls).toHaveLength(folderCalls + 1);
    expect(worker.searches).toHaveLength(searches + 1);
  });

  it('refreshes the list at most every 2 s while progress comes in', async () => {
    const { worker } = await listedModel({ scan: scanWith() });
    const searches = worker.searches.length;

    elementAt(worker.runs, 0).onProgress(PROGRESS);
    expect(worker.searches).toHaveLength(searches + 1);
    newest(worker.searches, 2).resolve();
    await settle();
    await vi.advanceTimersByTimeAsync(500);
    elementAt(worker.runs, 0).onProgress(PROGRESS);
    await vi.advanceTimersByTimeAsync(500);
    elementAt(worker.runs, 0).onProgress(PROGRESS);
    await vi.advanceTimersByTimeAsync(LIST_REFRESH_MS - 1000 - 1);
    expect(worker.searches).toHaveLength(searches + 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(worker.searches).toHaveLength(searches + 2);
  });

  it('refreshes the list once when a run ends while a progress refresh waits', async () => {
    const { worker } = await listedModel({ scan: scanWith() });
    elementAt(worker.runs, 0).onProgress(PROGRESS);
    newest(worker.searches, 2).resolve();
    await settle();
    await vi.advanceTimersByTimeAsync(PROGRESS_INTERVAL_MS);
    elementAt(worker.runs, 0).onProgress(PROGRESS);
    const searches = worker.searches.length;

    elementAt(worker.runs, 0).resolve(FINISHED);
    await settle();
    newest(worker.folderCalls, 2).resolve([]);
    await settle();
    expect(worker.searches).toHaveLength(searches + 1);
    newest(worker.searches, 3).resolve();
    await settle();
    await vi.advanceTimersByTimeAsync(LIST_REFRESH_MS);

    expect(worker.searches).toHaveLength(searches + 1);
  });

  it('refreshes the list at once on the first progress of the next run', async () => {
    const { model, worker } = await listedModel({ scan: scanWith() });
    elementAt(worker.runs, 0).onProgress(PROGRESS);
    newest(worker.searches, 2).resolve();
    await settle();
    elementAt(worker.runs, 0).resolve(FINISHED);
    await settle();
    newest(worker.folderCalls, 2).resolve([]);
    await settle();
    newest(worker.searches, 3).resolve();
    await settle();
    model.startIndexing();
    const searches = worker.searches.length;

    elementAt(worker.runs, 1).onProgress(PROGRESS);

    expect(worker.searches).toHaveLength(searches + 1);
  });

  it('keeps the report while only progress changes', async () => {
    const { model, worker } = await listedModel({ scan: scanWith() });
    const { index, searchFolders, emptyList } = model.state;
    const report = index.report;
    expect(report).toBeDefined();

    elementAt(worker.runs, 0).onProgress(PROGRESS);
    expect(model.state.index).not.toBe(index);
    expect(model.state.index.progress).toEqual(PROGRESS);
    expect(model.state.index.report).toBe(report);
    expect(model.state.searchFolders).toBe(searchFolders);
    expect(model.state.emptyList).toBe(emptyList);

    elementAt(worker.runs, 0).resolve(FINISHED);
    await settle();
    expect(model.state.index.report).toEqual(report);
    expect(model.state.index.report).not.toBe(report);
  });

  it('builds the tree from the report for an index-only archive', async () => {
    const { model, worker } = modelWith({
      record: { id: 'mail', rootName: 'Old mail', lastOpenedAt: 0 },
    });
    worker.report.mailboxes = [mailboxIn('Inbox')];
    expect(model.state.rootName).toBe('Old mail');
    expect(model.state.tree).toMatchObject({ name: 'Old mail', children: [] });

    await model.open();

    expect(model.state.tree).toMatchObject({
      name: 'Old mail',
      children: [{ name: 'Inbox', path: 'Inbox' }],
    });
    expect(model.state.searchFolders).toEqual([
      { value: 'Inbox', label: 'Inbox' },
    ]);
  });

  it('shows the scan tree for an open folder', async () => {
    const scan = scanWith();
    const { model, worker } = modelWith({ scan });
    worker.report.mailboxes = [mailboxIn('Elsewhere')];
    expect(model.state.rootName).toBe('mail');
    expect(model.state.tree).toBe(scan.tree);
    await model.open();
    expect(model.state.tree).toBe(scan.tree);
    expect(model.state.indexOnly).toBe(false);
  });

  it('names the archive after its id without a record or a scan', () => {
    const { model } = modelWith();
    expect(model.state.rootName).toBe('mail');
  });

  it('names the scope after the folder, also one the tree lacks', async () => {
    const { model, worker } = modelWith({ scan: scanWith() });
    expect(model.state.scopeName).toBeNull();
    model.selectFolder('Inbox');
    expect(model.state.scopeName).toBe('Inbox');
    model.selectFolder('Nowhere/Lost');
    expect(model.state.scopeName).toBe('Lost');

    model.setQuery('x');
    await model.open();
    newest(worker.searches, 1).resolve({ rows: [], total: 0 });
    await settle();
    expect(model.state.emptyList).toEqual({
      text: 'No messages match this search in Lost.',
      offerAllFolders: true,
    });
  });

  it('describes the empty list for the filter on screen', async () => {
    const { model, worker } = modelWith({ scan: scanWith() });
    model.setQuery('x');
    model.selectFolder('Inbox');
    await model.open();
    newest(worker.searches, 1).resolve({ rows: [], total: 0 });
    await settle();
    expect(model.state.emptyList).toEqual({
      text: 'No messages match this search in Inbox.',
      offerAllFolders: true,
    });

    model.setQuery('');
    expect(model.state.emptyList).toEqual({
      text: 'No messages match this search in Inbox.',
      offerAllFolders: true,
    });
    newest(worker.searches, 2).resolve({ rows: [], total: 0 });
    await settle();
    expect(model.state.index.state).toEqual({ kind: 'running' });
    expect(model.state.emptyList).toEqual({
      text: 'Messages appear here as they are indexed.',
      offerAllFolders: false,
    });
  });

  it('announces the count of a new filter', async () => {
    const { model, worker } = modelWith();
    await model.open();
    expect(model.state.listAnnouncement).toBe('');

    newest(worker.searches, 1).resolve({ rows: rowsUpTo(3), total: 3 });
    await settle();
    expect(model.state.listAnnouncement).toBe('3 messages');

    model.setQuery('x');
    newest(worker.searches, 2).resolve({ rows: [], total: 0 });
    await settle();
    expect(model.state.listAnnouncement).toBe('No messages match this search.');
  });

  it('announces nothing while indexing refreshes the list', async () => {
    const { model, worker } = modelWith({ scan: scanWith() });
    await model.open();
    expect(model.state.index.state).toEqual({ kind: 'running' });
    newest(worker.searches, 1).resolve({ rows: [], total: 0 });
    await settle();
    expect(model.state.listAnnouncement).toBe(
      'Messages appear here as they are indexed.',
    );

    elementAt(worker.runs, 0).onProgress(PROGRESS);
    newest(worker.searches, 2).resolve({ rows: rowsUpTo(5), total: 5 });
    await settle();

    expect(model.state.list.total).toBe(5);
    expect(model.state.listAnnouncement).toBe(
      'Messages appear here as they are indexed.',
    );
  });

  it('announces the finished index', async () => {
    const { model, worker } = await finishedRunListing(12);
    expect(model.state.listAnnouncement).toBe('12 messages');
    expect((await finishedRunListing(0)).model.state.listAnnouncement).toBe(
      'This folder is empty.',
    );

    void model.refreshList();
    newest(worker.searches, 3).resolve({ rows: rowsUpTo(13), total: 13 });
    await settle();
    expect(model.state.list.total).toBe(13);
    expect(model.state.listAnnouncement).toBe('12 messages');
  });

  it('announces a canceled run once', async () => {
    const { model, worker } = await finishedRunListing(7, CANCELED);
    expect(model.state.index.state).toEqual({ kind: 'canceled' });
    expect(model.state.listAnnouncement).toBe('7 messages');

    void model.refreshList();
    newest(worker.searches, 3).resolve({ rows: rowsUpTo(8), total: 8 });
    await settle();
    expect(model.state.list.total).toBe(8);
    expect(model.state.listAnnouncement).toBe('7 messages');
  });

  it('counts the problems of the report', async () => {
    const { model, worker } = modelWith();
    worker.report.mailboxes = [
      mailboxIn('Inbox', { issues: [{ kind: 'parse-error', count: 2 }] }),
      mailboxIn('Sent', { issues: [{ kind: 'read-error', count: 1 }] }),
    ];
    expect(model.state.problemCount).toBe(0);
    await model.open();
    expect(model.state.problemCount).toBe(3);
  });

  it('marks an unfinished index only without the folder', async () => {
    const indexOnly = modelWith();
    indexOnly.worker.report.mailboxes = [
      mailboxIn('Inbox', { complete: false }),
    ];
    expect(indexOnly.model.state.indexUnfinished).toBe(false);
    await indexOnly.model.open();
    expect(indexOnly.model.state.indexUnfinished).toBe(true);

    const finished = modelWith();
    finished.worker.report.mailboxes = [mailboxIn('Inbox')];
    await finished.model.open();
    expect(finished.model.state.indexUnfinished).toBe(false);

    const withFolder = modelWith({ scan: scanWith() });
    withFolder.worker.report.mailboxes = [
      mailboxIn('Inbox', { complete: false }),
    ];
    await withFolder.model.open();
    expect(withFolder.model.state.indexUnfinished).toBe(false);
  });

  it('cancels the run', async () => {
    const { model, worker } = modelWith({ scan: scanWith() });
    await model.open();
    model.cancelIndexing();
    expect(worker.cancels()).toBe(1);
  });
});
