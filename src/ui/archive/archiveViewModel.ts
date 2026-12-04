import type { QueryWarning } from '../../core/query/ast';
import { hasRankedTerms, type SearchSort } from '../../core/query/compileQuery';
import { parseQuery } from '../../core/query/parseQuery';
import type { MessageRow } from '../../core/query/searchMessages';
import type { AppWorkerApi } from '../../worker/api';
import { READER_SELECT_DELAY_MS } from '../keyboard/shortcuts';
import type { ListMove } from '../list/listNavigation';
import { ListSelection } from '../list/listSelection';
import { effectiveSort } from '../list/listSort';
import {
  MessageListModel,
  type ListFailure,
  type ListFilter,
} from '../list/messageListModel';
import { describeMessageCount } from '../list/rowText';
import type { RowRange } from '../list/visibleRange';
import { ReaderModel } from '../reader/readerModel';
import { StateStore, type StateSource } from '../stateStore';
import { localTimeZone } from '../text/formatDate';
import { debounce } from '../timing';

// Arrowing through folders must not queue a search for every folder passed.
export const FOLDER_KEY_DELAY_MS = 100;
// Scrolling through many positions must not queue a page fetch for each of them.
export const SCROLL_LOAD_DELAY_MS = 100;
const FIRST_ROW = { start: 0, end: 1 };

export type ArchiveViewWorker = Pick<
  AppWorkerApi,
  'search' | 'listFolders' | 'getMessage' | 'getRawMessage'
>;

export interface ArchiveViewOptions {
  /** Scrolls the message list to its first row; a new filter lists from the top. */
  scrollListToTop(): void;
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
  /** The selected folder's raw path; '' while the list covers all folders. */
  readonly folderPath: string;
  readonly includeDeleted: boolean;
  /** The sort in effect: `relevance` only while the query has ranked terms. */
  readonly sort: SearchSort;
  readonly ranked: boolean;
  /** Messages per raw folder path; undefined until the first count lands. */
  readonly folderCounts: ReadonlyMap<string, number> | undefined;
  readonly list: ListState;
  readonly selectedId: number | null;
  /** The count beside the search box; null while a different filter loads or before the first answer. */
  readonly resultCount: string | null;
  /** Warnings of the query on screen; none while a different filter loads. */
  readonly warnings: QueryWarning[];
}

export type ListControls = Pick<
  ArchiveViewModel,
  'showRows' | 'refreshList' | 'select' | 'moveSelection' | 'followSelectedRow'
>;

export class ArchiveViewModel implements StateSource<ArchiveViewState> {
  readonly reader: ReaderModel;
  private readonly list: MessageListModel;
  private readonly selection: ListSelection;
  private readonly store: StateStore<ArchiveViewState>;
  private sortChoice: SearchSort = 'relevance';
  private listing = false;
  private delayNextFilter = false;
  private disposed = false;
  private folderCountsRequest = 0;
  private visible: RowRange = { start: 0, end: 0 };
  private readonly applyFilterLater = debounce(
    () => this.applyFilter(),
    FOLDER_KEY_DELAY_MS,
  );
  private readonly loadLater = debounce(
    (visible: RowRange) => void this.list.load(visible),
    SCROLL_LOAD_DELAY_MS,
  );
  private readonly showSelectedLater = debounce(
    (id: number | null) => this.reader.show(id),
    READER_SELECT_DELAY_MS,
  );

  constructor(
    private readonly worker: ArchiveViewWorker,
    private readonly options: ArchiveViewOptions,
  ) {
    this.list = new MessageListModel(
      (filter, offset, limit, withTotal) => {
        // The list model has no dispose: a refresh that waited for a pending page still fetches after it.
        if (this.disposed) {
          return Promise.reject(new Error('The archive view is closed.'));
        }
        return this.worker.search({
          query: filter.query,
          sort: filter.sort,
          offset,
          limit,
          includeDeleted: filter.includeDeleted,
          withTotal,
          folderPath: filter.folderPath ?? undefined,
          timeZone: localTimeZone(),
        });
      },
      () => {
        if (this.disposed) return;
        if (this.list.filter !== this.state.list.filter) {
          this.selection.forgetIndex();
        }
        this.store.update(this.listParts());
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
    this.reader = new ReaderModel(worker);
    this.store = new StateStore<ArchiveViewState>({
      query: '',
      folderPath: '',
      includeDeleted: false,
      sort: effectiveSort(this.sortChoice, false),
      ranked: false,
      folderCounts: undefined,
      ...this.listParts(),
      selectedId: null,
    });
  }

  get state(): ArchiveViewState {
    return this.store.state;
  }

  subscribe(listener: () => void): () => void {
    return this.store.subscribe(listener);
  }

  /** Lists the current filter from the top and counts folders; called once the index is open. Task 5 makes it private. */
  startListing(): void {
    if (this.disposed) return;
    this.listing = true;
    this.applyFilterChange();
    void this.reloadFolderCounts();
  }

  setQuery(text: string): void {
    if (text === this.state.query) return;
    const ranked = hasRankedTerms(parseQuery(text).ast);
    this.changeFilter({
      query: text,
      ranked,
      sort: effectiveSort(this.sortChoice, ranked),
    });
  }

  /** A folder chosen by keyboard lists after FOLDER_KEY_DELAY_MS, so arrowing through folders queues no search per folder. */
  selectFolder(path: string, viaKeyboard: boolean): void {
    if (path === this.state.folderPath) return;
    this.delayNextFilter = viaKeyboard;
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

  /** Remembers the rows on screen and loads them once they stop changing for SCROLL_LOAD_DELAY_MS. Publishes nothing. */
  showRows(visible: RowRange): void {
    this.visible = visible;
    this.loadLater(visible);
  }

  /** Refetches the current filter for the rows on screen. */
  refreshList(): Promise<void> {
    return this.list.refresh(this.visible);
  }

  /** Selects a row; the reader follows after READER_SELECT_DELAY_MS, so holding a key reads no message per row passed. */
  select(id: number, index: number): void {
    this.selection.select(id, index);
    this.publishSelection();
  }

  async moveSelection(
    direction: ListMove,
    pageRows: number,
  ): Promise<number | undefined> {
    if (this.disposed) return undefined;
    const index = await this.selection.move(direction, pageRows, this.visible);
    if (index !== undefined) this.publishSelection();
    return index;
  }

  /** Publishes nothing. */
  followSelectedRow(): number {
    return this.selection.followSelectedRow();
  }

  /** Task 5 makes it private. */
  async reloadFolderCounts(): Promise<void> {
    if (this.disposed) return;
    const request = ++this.folderCountsRequest;
    try {
      const counts = await this.worker.listFolders({
        includeDeleted: this.state.includeDeleted,
      });
      if (request !== this.folderCountsRequest || this.disposed) return;
      this.store.update({
        folderCounts: new Map(counts.map((c) => [c.folderPath, c.messages])),
      });
    } catch {
      // The counts only decorate the tree, so a failed read keeps the last ones.
    }
  }

  /** Cancels the timers and stops the reader; later answers publish nothing. */
  dispose(): void {
    this.disposed = true;
    this.applyFilterLater.cancel();
    this.loadLater.cancel();
    this.showSelectedLater.cancel();
    this.reader.dispose();
  }

  private publishSelection(): void {
    const id = this.selection.id;
    if (this.disposed || id === this.state.selectedId) return;
    this.store.update({ selectedId: id });
    this.showSelectedLater(id);
  }

  private changeFilter(change: Partial<ArchiveViewState>): void {
    if (this.disposed) return;
    this.store.update(change);
    if (this.listing) this.applyFilterChange();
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

  // Every filter change starts over at the top of the list.
  private applyFilter(): void {
    const { query, folderPath, includeDeleted, sort } = this.state;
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

  private listParts(): Pick<
    ArchiveViewState,
    'list' | 'resultCount' | 'warnings'
  > {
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
      warnings: searching ? [] : list.warnings,
    };
  }
}
