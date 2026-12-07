import {
  exceedsMemoryModeLimit,
  type FolderNode,
  type ScanResult,
} from '../../core/archive/model';
import type { IndexReport } from '../../core/index/indexReport';
import { elementAt } from '../../core/indexedAccess';
import type { QueryWarning } from '../../core/query/ast';
import { hasRankedTerms, type SearchSort } from '../../core/query/compileQuery';
import { unknownFolderWarnings } from '../../core/query/folderWarnings';
import { highlightTermsOf } from '../../core/query/highlightTerms';
import { parseQuery } from '../../core/query/parseQuery';
import type { MessageRow } from '../../core/query/searchMessages';
import type { AppWorkerApi, FolderSource, StorageMode } from '../../worker/api';
import type { ArchiveRecord } from '../rememberedArchives/archiveStore';
import { READER_SELECT_DELAY_MS } from '../keyboard/shortcuts';
import {
  describeEmptyList,
  type EmptyListDescription,
} from '../list/emptyList';
import type { ListMove } from '../list/listNavigation';
import { ListSelection } from '../list/listSelection';
import { effectiveSort } from '../list/listSort';
import {
  LIST_REFRESH_MS,
  MessageListModel,
  type ListFailure,
  type ListFilter,
} from '../list/messageListModel';
import { describeMessageCount } from '../list/rowText';
import type { RenderedRows } from '../list/visibleRange';
import { ReaderModel } from '../reader/readerModel';
import { StateStore, type StateSource } from '../stateStore';
import {
  requestPersistenceOnce,
  type PersistentStorage,
} from '../storage/persistence';
import { localTimeZone } from '../text/formatDate';
import { debounce, throttle } from '../timing';
import { folderOptions, type FolderOption } from './folderOptions';
import {
  IndexLifecycle,
  type IndexLifecycleWorker,
  type IndexView,
} from './indexLifecycle';
import { folderTreeFromReport } from './indexedTree';
import { isIndexUnfinished, summarizeIssues } from './indexText';
import { folderLabel } from './treeNavigation';

// Arrowing through folders must not queue a search for every folder passed.
export const FOLDER_KEY_DELAY_MS = 100;
// Scrolling through many positions must not queue a page fetch for each of them.
export const SCROLL_LOAD_DELAY_MS = 100;
export const PROGRESS_INTERVAL_MS = 100;
const FIRST_ROW = { start: 0, end: 1 };
const NO_MAILBOXES: IndexReport = { mailboxes: [] };

function holdsSameItems<T>(
  previous: readonly T[],
  next: readonly T[],
  isSame: (a: T, b: T) => boolean = (a, b) => a === b,
): boolean {
  return (
    previous.length === next.length &&
    previous.every((item, index) => isSame(item, elementAt(next, index)))
  );
}

// The reader sanitizes the open message again whenever it gets another array.
function keepSameWords(
  previous: readonly string[],
  next: readonly string[],
): readonly string[] {
  return holdsSameItems(previous, next) ? previous : next;
}

// The search bar draws its warnings again whenever it gets another array.
function keepSameWarnings(
  previous: QueryWarning[],
  next: QueryWarning[],
): QueryWarning[] {
  return holdsSameItems(
    previous,
    next,
    (a, b) => a.kind === b.kind && a.token === b.token,
  )
    ? previous
    : next;
}

export type ArchiveViewWorker = IndexLifecycleWorker &
  Pick<AppWorkerApi, 'search' | 'listFolders' | 'getMessage' | 'getRawMessage'>;

export interface ArchiveViewOptions {
  archiveId: string;
  /** Absent while the archive's folder isn't open: the view then reads the index alone. */
  scan?: ScanResult;
  record?: ArchiveRecord;
  /** How the open folder was picked; absent while the folder isn't open. */
  sourceKind?: FolderSource['kind'];
  storageMode: StorageMode;
  /** Asked once to keep the index when a run starts in persistent storage. */
  storage: PersistentStorage | undefined;
  /** Scrolls the message list to its first row; a new filter lists from the top. */
  scrollListToTop(): void;
}

export interface SelectFolderOptions {
  /** Lists after FOLDER_KEY_DELAY_MS, so arrowing through folders queues no search per folder. */
  viaKeyboard?: boolean;
}

export interface ListState {
  /** The filter of the rows on screen; it keeps its identity across refreshes. */
  readonly filter: ListFilter | undefined;
  readonly total: number | undefined;
  readonly hiddenDeleted: number;
  readonly error: ListFailure | undefined;
  readonly busy: boolean;
  readonly searching: boolean;
  /** Reads the rows the list holds now; the list state is replaced whenever they change. */
  rowAt(index: number): MessageRow | undefined;
}

export interface ArchiveViewState {
  readonly query: string;
  /** The words the reader marks; the same array while the words stay the same. */
  readonly highlightTerms: readonly string[];
  /** The selected folder's raw path; '' while the list covers all folders. */
  readonly folderPath: string;
  readonly includeDeleted: boolean;
  /** The sort in effect: `relevance` only while the query has ranked terms. */
  readonly sort: SearchSort;
  readonly ranked: boolean;
  /** Messages per raw folder path; undefined until the first count lands. */
  readonly folderCounts: ReadonlyMap<string, number> | undefined;
  /** The `includeDeleted` the folder counts were loaded with; undefined until the first count lands. */
  readonly folderCountsIncludeDeleted: boolean | undefined;
  readonly list: ListState;
  readonly selectedId: number | null;
  /** The message the reader shows, as the list showed it when it was selected; undefined without one. */
  readonly readerRow: MessageRow | undefined;
  /** The count beside the search box; null while a different filter loads or before the first answer. */
  readonly resultCount: string | null;
  /** Warnings of the query on screen; none while a different filter loads. */
  readonly warnings: QueryWarning[];
  readonly rootName: string;
  readonly indexOnly: boolean;
  /** True once the index opened; until then nothing is listed from it. */
  readonly indexOpen: boolean;
  /** Files from the file input are snapshots, so indexing a changed mailbox needs the folder picked again. */
  readonly reindexNeedsFolder: boolean;
  readonly tree: FolderNode;
  readonly searchFolders: FolderOption[];
  /** The selected folder's name, from the tree or else its path; null for all folders. */
  readonly scopeName: string | null;
  readonly index: IndexView;
  readonly problemCount: number;
  readonly indexUnfinished: boolean;
  readonly showMemoryWarning: boolean;
  readonly emptyList: EmptyListDescription;
  /** What the list's status region says: the count or the empty text of a new filter, and once more after a run ends. */
  readonly listAnnouncement: string;
  /** The words the rows on screen mark, from the listing they show; the same array while the words stay the same. */
  readonly rowHighlightTerms: readonly string[];
}

type ReportParts = Pick<
  ArchiveViewState,
  'tree' | 'searchFolders' | 'problemCount' | 'indexUnfinished'
>;

type ViewParts = Pick<
  ArchiveViewState,
  | 'scopeName'
  | 'showMemoryWarning'
  | 'emptyList'
  | 'rowHighlightTerms'
  | 'warnings'
>;

export type ListControls = Pick<
  ArchiveViewModel,
  | 'showRows'
  | 'refreshList'
  | 'select'
  | 'moveSelection'
  | 'followSelectedRow'
  | 'selectedIndex'
>;

export class ArchiveViewModel implements StateSource<ArchiveViewState> {
  readonly reader: ReaderModel;
  private readonly list: MessageListModel;
  private readonly selection: ListSelection;
  private readonly lifecycle: IndexLifecycle;
  private readonly store: StateStore<ArchiveViewState>;
  private sortChoice: SearchSort = 'relevance';
  private listing = false;
  private memoryConfirmed = false;
  private readyToIndex = false;
  private delayNextFilter = false;
  private disposed = false;
  private folderCountsRequest = 0;
  private announcedFilter: ListFilter | undefined;
  private announceNextAnswer = false;
  private visible: RenderedRows = { start: 0, end: 0, firstInViewport: 0 };
  private readonly applyFilterLater = debounce(
    () => this.applyFilter(),
    FOLDER_KEY_DELAY_MS,
  );
  private readonly loadLater = debounce(
    (visible: RenderedRows) => void this.list.load(visible),
    SCROLL_LOAD_DELAY_MS,
  );
  private readonly showSelectedLater = debounce(
    (id: number | null, row: MessageRow | undefined) => {
      this.publish({ readerRow: row });
      this.reader.show(id);
    },
    READER_SELECT_DELAY_MS,
  );
  private readonly refreshWhileIndexing = throttle(
    () => void this.refreshList(),
    LIST_REFRESH_MS,
  );

  constructor(
    private readonly worker: ArchiveViewWorker,
    private readonly options: ArchiveViewOptions,
  ) {
    this.list = new MessageListModel(
      (filter, { offset, limit, withTotal }) =>
        this.worker.search(this.options.archiveId, {
          query: filter.query,
          sort: filter.sort,
          offset,
          limit,
          includeDeleted: filter.includeDeleted,
          withTotal,
          folderPath: filter.folderPath ?? undefined,
          timeZone: localTimeZone(),
        }),
      () => {
        if (this.list.filter !== this.state.list.filter) {
          this.selection.forgetIndex();
        }
        const listParts = this.listParts();
        let change: Partial<ArchiveViewState> = {
          ...listParts,
          ...this.announcement(listParts.list),
        };
        // The reader would keep a message that no row of the list shows.
        if (this.list.total === 0) {
          change = { ...change, ...this.clearSelection() };
        }
        this.publish(change);
      },
    );
    const { list } = this;
    this.selection = new ListSelection({
      get total() {
        return list.total ?? 0;
      },
      rowAt: (index) => list.rowAt(index),
      load: (visible) => list.load(visible),
    });
    const { archiveId, scan, record } = options;
    this.reader = new ReaderModel(worker, archiveId);
    this.lifecycle = new IndexLifecycle(worker, {
      archiveId,
      existingOnly: scan === undefined,
      indexInMemoryConfirmed: () => this.memoryConfirmed,
      progressIntervalMs: PROGRESS_INTERVAL_MS,
      reloadFolderCounts: () => this.reloadFolderCounts(),
      onChange: (index) => this.showIndex(index),
    });
    const rootName = record?.rootName ?? scan?.tree.name ?? archiveId;
    const initial = {
      query: '',
      highlightTerms: [],
      folderPath: '',
      includeDeleted: false,
      sort: effectiveSort(this.sortChoice, false),
      ranked: false,
      folderCounts: undefined,
      folderCountsIncludeDeleted: undefined,
      ...this.listParts(),
      listAnnouncement: '',
      selectedId: null,
      readerRow: undefined,
      rootName,
      indexOnly: scan === undefined,
      indexOpen: false,
      reindexNeedsFolder: options.sourceKind === 'files',
      index: { state: { kind: 'idle' } },
      ...this.reportParts(undefined, rootName),
    } satisfies Omit<ArchiveViewState, keyof ViewParts>;
    this.store = new StateStore<ArchiveViewState>({
      ...initial,
      ...this.viewParts(initial),
    });
  }

  get state(): ArchiveViewState {
    return this.store.state;
  }

  subscribe(listener: () => void): () => void {
    return this.store.subscribe(listener);
  }

  /** Opens the index; once open, lists, counts and, with the folder present and no memory warning, indexes. */
  async open(): Promise<void> {
    if (this.disposed) return;
    const opened = await this.lifecycle.open();
    if (!opened || this.disposed) return;
    this.publish({ indexOpen: true });
    this.startListing();
    this.indexWhenReady();
  }

  /** Indexes the open folder; if the worker ran the index, reloads the open message and the list. */
  startIndexing(): void {
    if (this.disposed || this.options.scan === undefined) return;
    if (this.options.storageMode === 'opfs-sahpool') {
      void requestPersistenceOnce(this.options.storage);
    }
    void this.lifecycle.run().then((ran) => {
      if (!ran || this.disposed) return;
      // This reload replaces a list refresh still queued by the run's progress.
      this.refreshWhileIndexing.cancel();
      this.reader.reload();
      this.announceNextAnswer = true;
      void this.refreshList();
    });
  }

  cancelIndexing(): void {
    if (this.disposed) return;
    this.lifecycle.cancel();
  }

  /** The user's yes to indexing a large archive in memory. */
  confirmMemory(): void {
    if (this.disposed || this.memoryConfirmed) return;
    this.memoryConfirmed = true;
    this.publish({});
    this.indexWhenReady();
  }

  setQuery(text: string): void {
    if (text === this.state.query) return;
    const { ast } = parseQuery(text);
    const ranked = hasRankedTerms(ast);
    this.changeFilter({
      query: text,
      highlightTerms: keepSameWords(
        this.state.highlightTerms,
        highlightTermsOf(ast),
      ),
      ranked,
      sort: effectiveSort(this.sortChoice, ranked),
    });
  }

  selectFolder(path: string, options: SelectFolderOptions = {}): void {
    if (path === this.state.folderPath) return;
    this.delayNextFilter = options.viaKeyboard ?? false;
    this.changeFilter({ folderPath: path });
  }

  setIncludeDeleted(value: boolean): void {
    if (value === this.state.includeDeleted) return;
    this.changeFilter({ includeDeleted: value });
    if (this.listing) void this.reloadFolderCounts();
  }

  setSort(choice: SearchSort): void {
    this.sortChoice = choice;
    const sort = effectiveSort(choice, this.state.ranked);
    if (sort !== this.state.sort) this.changeFilter({ sort });
  }

  /** Remembers the rows on screen and loads them once unchanged for SCROLL_LOAD_DELAY_MS. Publishes nothing. */
  showRows(visible: RenderedRows): void {
    if (this.disposed) return;
    this.visible = visible;
    this.loadLater(visible);
  }

  /** Refetches the current filter for the rows on screen, then finds the selected row again. */
  async refreshList(): Promise<void> {
    await this.list.refresh(this.visible);
    await this.selection.relocate();
  }

  /** Selects a row; the reader follows after READER_SELECT_DELAY_MS, so a held key reads no message per row. */
  select(id: number, index: number): void {
    this.selection.select(id, index);
    this.publishSelection(index);
  }

  async moveSelection(
    direction: ListMove,
    pageRows: number,
  ): Promise<number | undefined> {
    if (this.disposed) return undefined;
    const index = await this.selection.move(direction, pageRows, this.visible);
    if (index !== undefined) this.publishSelection(index);
    return index;
  }

  /** Publishes nothing. */
  followSelectedRow(): number {
    return this.selection.followSelectedRow();
  }

  /** Publishes nothing. */
  selectedIndex(): number | null {
    return this.selection.index;
  }

  /** Cancels the timers and stops the reader, the list and the index run's reports; later answers publish nothing. */
  dispose(): void {
    this.disposed = true;
    this.applyFilterLater.cancel();
    this.loadLater.cancel();
    this.showSelectedLater.cancel();
    this.refreshWhileIndexing.cancel();
    this.reader.dispose();
    this.list.dispose();
    this.lifecycle.dispose();
  }

  /** Lists the current filter from the top and counts folders; called once the index is open. */
  private startListing(): void {
    if (this.disposed) return;
    this.listing = true;
    this.applyFilterChange();
    void this.reloadFolderCounts();
  }

  private async reloadFolderCounts(): Promise<void> {
    if (this.disposed) return;
    const request = ++this.folderCountsRequest;
    const { includeDeleted } = this.state;
    try {
      const counts = await this.worker.listFolders(this.options.archiveId, {
        includeDeleted,
      });
      if (request !== this.folderCountsRequest || this.disposed) return;
      this.publish({
        folderCounts: new Map(counts.map((c) => [c.folderPath, c.messages])),
        folderCountsIncludeDeleted: includeDeleted,
      });
    } catch {
      // The counts only decorate the tree, so a failed read keeps the last ones.
    }
  }

  private showIndex(index: IndexView): void {
    this.publish({
      index,
      ...(index.report !== this.state.index.report &&
        this.reportParts(index.report, this.state.rootName, this.state)),
    });
    if (index.state.kind === 'running' && index.progress) {
      this.refreshWhileIndexing();
    }
    this.indexWhenReady();
  }

  // A run starts each time the index is open, the folder present and no memory warning shown.
  private indexWhenReady(): void {
    const ready =
      this.state.indexOpen &&
      this.options.scan !== undefined &&
      !this.state.showMemoryWarning;
    const starts = ready && !this.readyToIndex;
    // Recorded first: a run reports `running` at once, and that report checks again.
    this.readyToIndex = ready;
    if (starts) this.startIndexing();
  }

  private publishSelection(index: number): void {
    const id = this.selection.id;
    if (this.disposed || id === this.state.selectedId) return;
    const row = this.list.rowAt(index);
    this.publish({ selectedId: id });
    this.showSelectedLater(id, row?.id === id ? row : undefined);
  }

  private clearSelection(): Pick<ArchiveViewState, 'selectedId' | 'readerRow'> {
    this.selection.clear();
    this.showSelectedLater.cancel();
    this.reader.show(null);
    return { selectedId: null, readerRow: undefined };
  }

  private changeFilter(change: Partial<ArchiveViewState>): void {
    if (this.disposed) return;
    this.publish(change);
    if (this.listing) this.applyFilterChange();
  }

  private publish(change: Partial<ArchiveViewState>): void {
    this.store.update({
      ...change,
      ...this.viewParts({ ...this.state, ...change }, this.state),
    });
  }

  private applyFilterChange(): void {
    if (this.delayNextFilter) {
      this.delayNextFilter = false;
      this.applyFilterLater();
    } else {
      this.applyFilterLater.cancel();
      this.applyFilter();
    }
  }

  // Every filter change starts over at the top of the list, where an index from the old listing means nothing.
  private applyFilter(): void {
    const { query, folderPath, includeDeleted, sort } = this.state;
    this.selection.forgetIndex();
    this.options.scrollListToTop();
    void this.list.setFilter(
      {
        query,
        folderPath: folderPath === '' ? null : folderPath,
        includeDeleted,
        sort,
      },
      FIRST_ROW,
    );
  }

  private listParts(): Pick<ArchiveViewState, 'list' | 'resultCount'> {
    const { list } = this;
    const { total, searching } = list;
    return {
      list: {
        filter: list.filter,
        total,
        hiddenDeleted: list.hiddenDeleted ?? 0,
        error: list.error,
        busy: list.busy,
        searching,
        rowAt: (index) => list.rowAt(index),
      },
      resultCount:
        total === undefined || searching ? null : describeMessageCount(total),
    };
  }

  /** The announcement for the first answer of a new filter and for the first answer after a run; none for other answers. */
  private announcement(
    list: ListState,
  ): Pick<ArchiveViewState, 'listAnnouncement'> | undefined {
    const { filter, total } = list;
    if (total === undefined) return undefined;
    // The list stops being busy when an answer replaces the rows; other changes keep it as it was.
    const answered = this.state.list.busy && !list.busy;
    const newFilter = filter !== this.announcedFilter;
    if (!newFilter && !(answered && this.announceNextAnswer)) return undefined;
    this.announcedFilter = filter;
    this.announceNextAnswer = false;
    return {
      listAnnouncement:
        total === 0
          ? this.emptyListOf({ ...this.state, list }).text
          : describeMessageCount(total),
    };
  }

  /** The parts that follow the report; a tree that stays the same keeps its folder options. */
  private reportParts(
    report: IndexReport | undefined,
    rootName: string,
    known?: Pick<ArchiveViewState, 'tree' | 'searchFolders'>,
  ): ReportParts {
    const { scan } = this.options;
    const tree =
      scan?.tree ?? folderTreeFromReport(rootName, report ?? NO_MAILBOXES);
    return {
      tree,
      searchFolders:
        tree === known?.tree ? known.searchFolders : folderOptions(tree),
      problemCount: report
        ? summarizeIssues(report).reduce((sum, { count }) => sum + count, 0)
        : 0,
      indexUnfinished:
        scan === undefined && report !== undefined && isIndexUnfinished(report),
    };
  }

  /** The parts derived from the rest of the state; an unchanged empty-list text, row words or warnings keep their identity. */
  private viewParts(
    state: Omit<ArchiveViewState, keyof ViewParts>,
    previous?: ViewParts,
  ): ViewParts {
    const { scan, storageMode } = this.options;
    const { tree, list, index } = state;
    const scopeName = folderLabel(tree, state.folderPath);
    const rowQuery = list.filter?.query ?? state.query;
    const emptyList = this.emptyListOf(state);
    return {
      scopeName,
      // The worker can want the confirmation even where the scan alone did not call for it.
      showMemoryWarning:
        scan !== undefined &&
        !this.memoryConfirmed &&
        (index.state.kind === 'needs-memory-confirmation' ||
          (storageMode === 'memory' && exceedsMemoryModeLimit(scan.counts))),
      emptyList:
        previous?.emptyList.text === emptyList.text &&
        previous.emptyList.offerAllFolders === emptyList.offerAllFolders
          ? previous.emptyList
          : emptyList,
      // The typed query's words are parsed already; only the rows of an older listing need their own.
      rowHighlightTerms: keepSameWords(
        previous?.rowHighlightTerms ?? [],
        rowQuery === state.query
          ? state.highlightTerms
          : highlightTermsOf(parseQuery(rowQuery).ast),
      ),
      warnings: keepSameWarnings(
        previous?.warnings ?? [],
        this.queryWarnings(list, state.searchFolders),
      ),
    };
  }

  /** The empty text of the filter on screen, or of the one typed before the first answer. */
  private emptyListOf({
    tree,
    list,
    index,
    query,
    folderPath,
  }: Pick<
    ArchiveViewState,
    'tree' | 'list' | 'index' | 'query' | 'folderPath'
  >): EmptyListDescription {
    return describeEmptyList({
      query: list.filter?.query ?? query,
      indexing: index.state.kind === 'running',
      folderName: folderLabel(
        tree,
        list.filter ? (list.filter.folderPath ?? '') : folderPath,
      ),
    });
  }

  /** The list's warnings, then one per folder term no folder matches; none while a different filter loads. */
  private queryWarnings(
    { filter, searching }: ListState,
    searchFolders: readonly FolderOption[],
  ): QueryWarning[] {
    if (searching || filter === undefined) return [];
    return [
      ...this.list.warnings,
      ...unknownFolderWarnings(
        parseQuery(filter.query).ast,
        searchFolders.map(({ value }) => value),
      ),
    ];
  }
}
