import type { SearchSort } from '../../core/query/compileQuery';
import type { QueryWarning } from '../../core/query/ast';
import type {
  MessageRow,
  SearchResponse,
} from '../../core/query/searchMessages';
import { describeError } from '../../core/errors';
import type { RowRange } from './visibleRange';

export const PAGE_SIZE = 100;
export const MAX_CACHED_PAGES = 20;
export const LIST_REFRESH_MS = 2000;

export interface ListFilter {
  query: string;
  folderPath: string | null;
  includeDeleted: boolean;
  sort: SearchSort;
}

export interface PageRequest {
  offset: number;
  limit: number;
  withTotal: boolean;
}

export type PageFetcher = (
  filter: ListFilter,
  page: PageRequest,
) => Promise<SearchResponse>;

export type ListFailure =
  { kind: 'too-complex' } | { kind: 'failed'; detail: string };

// Matched by name: the error crossed the worker boundary as a plain Error.
function listFailureOf(error: unknown): ListFailure {
  return error instanceof Error && error.name === 'QueryTooComplexError'
    ? { kind: 'too-complex' }
    : { kind: 'failed', detail: describeError(error) };
}

/** A refresh asked for while a generation was pending; the waiting ones run as one once it has landed. */
interface WaitingRefresh {
  landed: () => void;
  failed: (error: unknown) => void;
}

/** The pages of one filter. A response only counts while its generation is current or pending. */
interface Generation {
  filter: ListFilter;
  pages: Map<number, MessageRow[]>;
  inFlight: Map<number, Promise<void>>;
  total: number | undefined;
  hiddenDeleted: number | undefined;
  warnings: QueryWarning[];
  totalRequested: boolean;
  failure: ListFailure | undefined;
  waitingRefreshes: WaitingRefresh[];
}

const sameFilter = (a: ListFilter, b: ListFilter) =>
  a.query === b.query &&
  a.folderPath === b.folderPath &&
  a.includeDeleted === b.includeDeleted &&
  a.sort === b.sort;

const pageOf = (index: number) => Math.floor(index / PAGE_SIZE);

function pagesCovering({ start, end }: RowRange): number[] {
  if (end <= start) return [];
  return Array.from(
    { length: pageOf(end - 1) - pageOf(start) + 1 },
    (_, i) => pageOf(start) + i,
  );
}

export class MessageListModel {
  error: ListFailure | undefined;

  private current: Generation | undefined;
  private pending: Generation | undefined;
  private lastRange: RowRange = { start: 0, end: 0 };
  private disposed = false;

  constructor(
    private readonly fetchPage: PageFetcher,
    private readonly onChange: () => void,
  ) {}

  get filter(): ListFilter | undefined {
    return this.current?.filter;
  }

  /** True from the start of a generation until its visible pages have swapped in. */
  get busy(): boolean {
    return this.pending !== undefined;
  }

  /** True while the rows on screen answer an older filter than the one pending; refreshes of the same filter don't count. */
  get searching(): boolean {
    const { current, pending } = this;
    return (
      current !== undefined &&
      pending !== undefined &&
      !sameFilter(current.filter, pending.filter)
    );
  }

  get total(): number | undefined {
    return this.current?.total;
  }

  get hiddenDeleted(): number | undefined {
    return this.current?.hiddenDeleted;
  }

  get warnings(): QueryWarning[] {
    return this.current?.warnings ?? [];
  }

  rowAt(index: number): MessageRow | undefined {
    return this.current?.pages.get(pageOf(index))?.[index % PAGE_SIZE];
  }

  setFilter(filter: ListFilter, visible: RowRange): Promise<void> {
    if (this.disposed) return Promise.resolve();
    return this.startGeneration(filter, visible);
  }

  /** Refetches the current filter. While a request is pending it starts nothing: the pending one lands first, then one refresh runs with the latest range. */
  async refresh(visible: RowRange): Promise<void> {
    if (this.disposed) return;
    const { pending, current } = this;
    if (pending) {
      this.lastRange = visible;
      await new Promise<void>((landed, failed) => {
        pending.waitingRefreshes.push({ landed, failed });
      });
    } else if (current) {
      await this.startGeneration(current.filter, visible);
    }
  }

  async load(visible: RowRange): Promise<void> {
    const generation = this.current;
    // A failed page is retried by refresh or a filter change only, never by the next load.
    if (!generation || generation.failure || this.disposed) return;
    this.lastRange = visible;
    const known = generation.total;
    const range =
      known === undefined
        ? visible
        : { start: visible.start, end: Math.min(visible.end, known) };
    const pages = pagesCovering(range);
    if (pages.length === 0 && generation.total === undefined) pages.push(0);
    await Promise.all(pages.map((page) => this.ensurePage(generation, page)));
    if (generation !== this.current || this.disposed) return;
    const evicted = this.evict(generation);
    const errorChanged = this.error !== generation.failure;
    this.error = generation.failure;
    if (evicted || errorChanged) this.onChange();
  }

  /** Fetches nothing more and calls `onChange` no more; refreshes that wait for a pending generation settle at once. */
  dispose(): void {
    this.disposed = true;
    this.pending?.waitingRefreshes.forEach(({ landed }) => landed());
  }

  private async startGeneration(
    filter: ListFilter,
    visible: RowRange,
  ): Promise<void> {
    const generation: Generation = {
      filter,
      pages: new Map(),
      inFlight: new Map(),
      total: undefined,
      hiddenDeleted: undefined,
      warnings: [],
      totalRequested: false,
      failure: undefined,
      waitingRefreshes: [],
    };
    // A filter change drops the refresh that waited for the generation it supersedes.
    this.pending?.waitingRefreshes.forEach(({ landed }) => landed());
    this.pending = generation;
    this.lastRange = visible;
    this.onChange();
    const pages = pagesCovering(visible);
    if (pages.length === 0) pages.push(0);
    await Promise.all(pages.map((page) => this.ensurePage(generation, page)));
    if (generation !== this.pending || this.disposed) return;
    this.pending = undefined;
    const current = this.current;
    if (generation.failure && current?.filter === filter) {
      // A failed refresh keeps the rows the user already sees.
      current.failure = generation.failure;
    } else {
      this.current = generation;
      this.evict(generation);
    }
    this.error = generation.failure;
    this.onChange();
    const { waitingRefreshes } = generation;
    if (waitingRefreshes.length > 0) {
      // Loads and later refreshes may have moved the visible range while these waited.
      this.startGeneration(filter, this.lastRange).then(
        () => waitingRefreshes.forEach(({ landed }) => landed()),
        (error: unknown) =>
          waitingRefreshes.forEach(({ failed }) => failed(error)),
      );
    }
  }

  private isLive(generation: Generation): boolean {
    return (
      !this.disposed &&
      (generation === this.current || generation === this.pending)
    );
  }

  private ensurePage(generation: Generation, page: number): Promise<void> {
    if (generation.pages.has(page)) return Promise.resolve();
    const inFlight = generation.inFlight.get(page);
    if (inFlight) return inFlight;

    const withTotal = !generation.totalRequested;
    generation.totalRequested = true;
    const request = this.fetchPage(generation.filter, {
      offset: page * PAGE_SIZE,
      limit: PAGE_SIZE,
      withTotal,
    }).then(
      (response) => {
        if (!this.isLive(generation)) return;
        generation.pages.set(page, response.rows);
        if (withTotal) {
          generation.total = response.total;
          generation.hiddenDeleted = response.hiddenDeleted;
          generation.warnings = response.warnings;
        }
        if (generation === this.current) this.onChange();
      },
      (error: unknown) => {
        if (withTotal) generation.totalRequested = false;
        generation.failure ??= listFailureOf(error);
      },
    );
    const tracked = request.finally(() => generation.inFlight.delete(page));
    generation.inFlight.set(page, tracked);
    return tracked;
  }

  private evict(generation: Generation): boolean {
    const excess = generation.pages.size - MAX_CACHED_PAGES;
    if (excess <= 0) return false;
    const keep = pagesCovering(this.lastRange);
    const first = keep[0] ?? 0;
    const last = keep[keep.length - 1] ?? first;
    const distance = (page: number) =>
      page < first ? first - page : Math.max(0, page - last);
    [...generation.pages.keys()]
      .sort((a, b) => distance(b) - distance(a))
      .slice(0, excess)
      .forEach((page) => generation.pages.delete(page));
    return true;
  }
}
