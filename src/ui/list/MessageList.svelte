<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { debounce } from '../timing';
  import type { SearchSort } from '../../core/query/compileQuery';
  import { formatListDate, formatLongDate, isoDate } from '../text/formatDate';
  import { dateSortAfterClick } from './listSort';
  import type { EmptyListDescription } from './emptyList';
  import { moveSelection, type ListMove } from './listNavigation';
  import { MessageListModel, PAGE_SIZE } from './messageListModel';
  import { describeMessageCount, senderLabel, subjectLabel } from './rowText';
  import {
    rowOffset,
    scrollGeometry,
    scrollTopForRow,
    virtualTop,
  } from './scrollGeometry';
  import { ROW_HEIGHT, visibleRange, type RowRange } from './visibleRange';

  interface Props {
    model: MessageListModel;
    /** Changes whenever the model reports a change; the model itself is not reactive. */
    revision: number;
    selectedId: number | null;
    onSelect: (id: number) => void;
    /** The sort in effect, so `relevance` only while the query has ranked text. */
    sort: SearchSort;
    ranked: boolean;
    onSort: (choice: SearchSort) => void;
    includeDeleted: boolean;
    onIncludeDeleted: (value: boolean) => void;
    empty: EmptyListDescription;
    onSearchAllFolders: () => void;
  }

  const {
    model,
    revision,
    selectedId,
    onSelect,
    sort,
    ranked,
    onSort,
    includeDeleted,
    onIncludeDeleted,
    empty,
    onSearchAllFolders,
  }: Props = $props();

  const MOVE_KEYS: Record<string, ListMove> = {
    ArrowDown: 'next-message',
    ArrowUp: 'previous-message',
    Home: 'first-message',
    End: 'last-message',
    PageDown: 'page-down',
    PageUp: 'page-up',
  };
  // Scrolling through many positions must not queue a page fetch for each of them.
  const SCROLL_LOAD_DELAY_MS = 100;
  // How far around the last selected index the selected message is looked for.
  const SELECTION_SEARCH_ROWS = 2 * PAGE_SIZE;

  let viewport = $state<HTMLDivElement>();
  let showDeleted = $state<HTMLInputElement>();
  let scrollTop = $state(0);
  let viewportHeight = $state(0);
  let lastSelectedIndex: number | null = null;
  let moveCount = 0;
  let pendingTarget: number | null = null;
  let announcement = $state('');

  const snapshot = $derived.by(() => {
    void revision;
    return {
      total: model.total,
      hiddenDeleted: model.hiddenDeleted ?? 0,
      error: model.error,
      filter: model.filter,
      busy: model.busy,
      searching: model.searching,
    };
  });
  // Stable across refreshes, which keep the filter object of the list they replace.
  const listFilter = $derived(snapshot.filter);
  const total = $derived(snapshot.total ?? 0);
  const geometry = $derived(scrollGeometry(total, viewportHeight));
  const range = $derived(
    visibleRange(virtualTop(scrollTop, geometry), viewportHeight, total),
  );
  const indices = $derived(
    Array.from({ length: range.end - range.start }, (_, i) => range.start + i),
  );
  const pageRows = $derived(
    Math.max(1, Math.floor(viewportHeight / ROW_HEIGHT)),
  );
  const dateDirection = $derived(sort === 'relevance' ? 'none' : sort);
  const dateLabel = $derived(
    {
      newest: 'Sort by date, newest first',
      oldest: 'Sort by date, oldest first',
      none: 'Sort by date',
    }[dateDirection],
  );
  const activeDescendant = $derived(
    selectedId !== null && indices.some((i) => rowAt(i)?.id === selectedId)
      ? `message-row-${selectedId}`
      : undefined,
  );

  function rowAt(index: number) {
    void revision;
    return model.rowAt(index);
  }

  const listDate = (seconds: number | null) =>
    formatListDate(seconds, new Date());

  const loadLater = debounce(
    (visible: RowRange) => void model.load(visible),
    SCROLL_LOAD_DELAY_MS,
  );
  onDestroy(() => loadLater.cancel());

  $effect(() => {
    loadLater(range);
  });

  $effect(() => {
    void listFilter;
    lastSelectedIndex = null;
    untrack(() => {
      if (snapshot.total === undefined) return;
      announcement =
        snapshot.total === 0
          ? empty.text
          : describeMessageCount(snapshot.total);
    });
  });

  // New messages shift the rows during indexing; the selected one stays where it is on screen.
  $effect(() => {
    void revision;
    untrack(keepSelectionInPlace);
  });

  export function resetScroll() {
    if (viewport) viewport.scrollTop = 0;
    scrollTop = 0;
  }

  /** Focuses the list, or the first control of its pane while the list is empty. */
  export function focus() {
    (viewport ?? showDeleted)?.focus();
  }

  export function refresh(): Promise<void> {
    return model.refresh(range);
  }

  function keepSelectionInPlace() {
    if (selectedId === null || lastSelectedIndex === null || !viewport) return;
    const found = findLoaded(selectedId, nearLastSelected());
    if (found === null || found === lastSelectedIndex) return;
    const shift = ((found - lastSelectedIndex) * ROW_HEIGHT) / geometry.ratio;
    lastSelectedIndex = found;
    viewport.scrollTop += shift;
    scrollTop = viewport.scrollTop;
  }

  function nearLastSelected(): RowRange {
    const center = lastSelectedIndex ?? 0;
    return {
      start: center - SELECTION_SEARCH_ROWS,
      end: center + SELECTION_SEARCH_ROWS,
    };
  }

  function findLoaded(id: number, { start, end }: RowRange): number | null {
    for (let i = Math.max(0, start); i < Math.min(total, end); i++) {
      if (rowAt(i)?.id === id) return i;
    }
    return null;
  }

  function indexOfSelected(): number | null {
    if (selectedId === null) return null;
    if (lastSelectedIndex !== null) {
      const near = findLoaded(selectedId, nearLastSelected());
      if (near !== null) return near;
    }
    return findLoaded(selectedId, range);
  }

  function select(index: number, id: number) {
    lastSelectedIndex = index;
    onSelect(id);
  }

  function reveal(index: number) {
    if (!viewport) return;
    const next = scrollTopForRow(index, scrollTop, viewportHeight, geometry);
    if (next === scrollTop) return;
    viewport.scrollTop = next;
    scrollTop = viewport.scrollTop;
  }

  function click(event: MouseEvent) {
    const row =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-message-id]')
        : null;
    if (!row) return;
    select(Number(row.dataset.index), Number(row.dataset.messageId));
  }

  function keydown(event: KeyboardEvent) {
    const key = MOVE_KEYS[event.key];
    if (!key || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    void move(key);
  }

  /** Selects the row the move leads to and scrolls it into view. */
  export async function move(direction: ListMove) {
    // A key pressed while an earlier move still loads continues from that move's target.
    const from = pendingTarget ?? indexOfSelected() ?? lastSelectedIndex;
    const target = moveSelection(from, direction, total, pageRows);
    if (target === null) return;
    pendingTarget = target;
    const thisMove = ++moveCount;
    const row = await loadRow(target);
    if (thisMove !== moveCount) return;
    pendingTarget = null;
    if (!row) return;
    select(target, row.id);
    reveal(target);
  }

  // A refresh can replace the generation while the page loads, so the page is asked for once more.
  async function loadRow(index: number) {
    for (let attempt = 0; attempt < 2 && !model.rowAt(index); attempt++) {
      await model.load({ start: index, end: index + 1 });
    }
    return model.rowAt(index);
  }

  function tryAgain() {
    viewport?.focus();
    void refresh();
  }
</script>

<div
  class="list"
  aria-busy={snapshot.busy}
  data-searching={snapshot.searching ? 'true' : undefined}
  data-testid="message-pane"
>
  <div class="summary">
    {#if snapshot.searching}
      <span class="muted" data-testid="list-searching">Searching…</span>
    {:else if snapshot.total !== undefined}
      <span data-testid="message-count">
        {describeMessageCount(snapshot.total)}
      </span>
    {/if}
    {#if snapshot.hiddenDeleted > 0 && !snapshot.searching}
      <span class="muted" data-testid="deleted-hidden">
        {snapshot.hiddenDeleted} deleted hidden
      </span>
    {/if}
    <label class="show-deleted">
      <input
        type="checkbox"
        data-testid="show-deleted"
        bind:this={showDeleted}
        checked={includeDeleted}
        onchange={(event) => onIncludeDeleted(event.currentTarget.checked)}
      />
      Show deleted
    </label>
  </div>
  {#if snapshot.error}
    <div class="error" role="alert">
      {#if snapshot.error.kind === 'too-complex'}
        <span data-testid="list-error">
          This search is too complex. Use fewer terms.
        </span>
      {:else}
        <span data-testid="list-error">
          Search failed: {snapshot.error.detail}
        </span>
        <button type="button" onclick={tryAgain}>Try again</button>
      {/if}
    </div>
  {/if}
  <div
    class="visually-hidden"
    role="status"
    aria-live="polite"
    data-testid="list-announcement"
  >
    {announcement}
  </div>
  <div class="columns">
    <span></span>
    <span>From</span>
    <span class="subject-heading">
      Subject
      {#if ranked}
        <button
          type="button"
          data-testid="sort-relevance"
          aria-pressed={sort === 'relevance'}
          onclick={() => onSort('relevance')}
        >
          Relevance
        </button>
      {/if}
    </span>
    <span></span>
    <span></span>
    <button
      type="button"
      class="date-heading"
      data-testid="sort-date"
      data-direction={dateDirection}
      aria-label={dateLabel}
      onclick={() => onSort(dateSortAfterClick(sort))}
    >
      Date
      {#if dateDirection !== 'none'}
        <span aria-hidden="true">{dateDirection === 'newest' ? '↓' : '↑'}</span>
      {/if}
    </button>
  </div>
  {#if snapshot.total === 0}
    <div class="empty">
      <p data-testid="list-empty">{empty.text}</p>
      {#if empty.offerAllFolders}
        <button
          type="button"
          data-testid="search-all-folders"
          onclick={onSearchAllFolders}
        >
          Search all folders
        </button>
      {/if}
    </div>
  {:else}
    <div
      class="viewport"
      role="listbox"
      tabindex="0"
      aria-label="Messages"
      aria-activedescendant={activeDescendant}
      data-testid="message-list"
      style:--row-height="{ROW_HEIGHT}px"
      bind:this={viewport}
      bind:clientHeight={viewportHeight}
      onscroll={() => viewport && (scrollTop = viewport.scrollTop)}
      onclick={click}
      onkeydown={keydown}
    >
      <div class="spacer" style:height="{geometry.contentHeight}px">
        {#each indices as index (index)}
          {@const row = rowAt(index)}
          {@const offset = rowOffset(index, scrollTop, geometry)}
          {#if row}
            <div
              class="row"
              role="option"
              id="message-row-{row.id}"
              data-testid="message-row"
              aria-selected={row.id === selectedId}
              aria-setsize={total}
              aria-posinset={index + 1}
              data-index={index}
              data-message-id={row.id}
              data-deleted={row.isDeleted}
              data-unread={row.isUnread}
              data-flagged={row.isFlagged}
              style:transform="translateY({offset}px)"
            >
              <span class="flag">
                {#if row.isFlagged}
                  <svg
                    viewBox="0 0 16 16"
                    role="img"
                    aria-label="Flagged"
                    data-testid="row-flag"
                  >
                    <path d="M4 2v12M4 3h8l-2 3 2 3H4" />
                  </svg>
                {/if}
              </span>
              <span
                class="sender"
                data-testid="row-sender"
                title={senderLabel(row)}
              >
                {senderLabel(row)}
              </span>
              <span
                class="subject"
                data-testid="row-subject"
                title={subjectLabel(row.subject)}
              >
                {subjectLabel(row.subject)}
              </span>
              <span class="attachment">
                {#if row.hasAttachment}
                  <svg
                    viewBox="0 0 16 16"
                    role="img"
                    aria-label="Has attachments"
                    data-testid="row-attachment"
                  >
                    <path
                      d="M10.5 5 6 9.5a1.4 1.4 0 0 0 2 2l5-5a3 3 0 0 0-4.2-4.2l-5 5a4.6 4.6 0 0 0 6.5 6.5"
                    />
                  </svg>
                {/if}
              </span>
              <span class="locations">
                {#if row.locationCount > 1}
                  <span
                    data-testid="row-locations"
                    title="{row.locationCount} copies"
                  >
                    ×{row.locationCount}
                  </span>
                {/if}
              </span>
              {#if row.date === null}
                <span class="date" data-testid="row-date"></span>
              {:else}
                <time
                  class="date"
                  data-testid="row-date"
                  datetime={isoDate(row.date)}
                  title={formatLongDate(row.date)}
                >
                  {listDate(row.date)}
                </time>
              {/if}
            </div>
          {:else}
            <div
              class="row blank"
              aria-hidden="true"
              style:transform="translateY({offset}px)"
            ></div>
          {/if}
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .list {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  .summary,
  .error {
    display: flex;
    flex: none;
    gap: 0.75rem;
    align-items: center;
    padding: 0.25rem 0.5rem;
  }

  .show-deleted {
    margin-left: auto;
  }

  .muted {
    color: var(--muted);
  }

  .columns,
  .row {
    display: grid;
    grid-template-columns: 20px 28% minmax(0, 1fr) 20px 4ch 11ch;
    column-gap: 0.25rem;
    align-items: center;
  }

  .columns {
    flex: none;
    padding: 0 0.5rem;
    overflow: hidden;
    scrollbar-gutter: stable;
    border-bottom: 1px solid var(--border);
    color: var(--muted);
    font-size: 0.85rem;
  }

  .columns button {
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .columns button[aria-pressed='true'] {
    color: var(--fg);
    font-weight: 600;
  }

  .subject-heading {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }

  .date-heading {
    text-align: right;
  }

  .viewport {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    scrollbar-gutter: stable;
  }

  /* The delay keeps quick queries from flashing; leaving the state is immediate. */
  .list[data-searching='true'] .viewport {
    opacity: 0.5;
    transition: opacity 150ms 300ms;
  }

  .spacer {
    position: relative;
  }

  .row {
    position: absolute;
    top: 0;
    right: 0;
    left: 0;
    box-sizing: border-box;
    height: var(--row-height);
    padding: 0 0.5rem;
    cursor: default;
  }

  .row[aria-selected='true'] {
    background: var(--selected-inactive);
  }

  .viewport:focus .row[aria-selected='true'] {
    background: var(--selected);
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  .sender,
  .subject,
  .date {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .date {
    text-align: right;
  }

  .row[data-unread='true'] :is(.sender, .subject) {
    font-weight: 600;
  }

  .row[data-deleted='true'] :is(.sender, .subject, .date) {
    color: var(--muted);
    text-decoration: line-through;
  }

  svg {
    display: block;
    width: 1rem;
    height: 1rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
  }

  .empty {
    padding: 1rem;
  }

  .empty p {
    margin: 0 0 0.5rem;
  }
</style>
