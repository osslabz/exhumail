<script lang="ts">
  import { untrack } from 'svelte';
  import type { SearchSort } from '../../core/query/compileQuery';
  import type { ListControls, ListState } from '../archive/archiveViewModel';
  import MarkedText from '../reader/MarkedText.svelte';
  import { highlightSegments } from '../reader/textSegments';
  import { countLabel } from '../text/countLabel';
  import { formatListDate, formatLongDate, isoDate } from '../text/formatDate';
  import {
    headerActionLabel,
    headerSortState,
    sortAfterHeaderClick,
  } from './listSort';
  import type { EmptyListDescription } from './emptyList';
  import type { ListMove } from './listNavigation';
  import {
    describeMessageCount,
    rowStatus,
    senderLabel,
    subjectLabel,
  } from './rowText';
  import {
    rowOffset,
    scrollGeometry,
    scrollTopForRow,
    virtualTop,
  } from './scrollGeometry';
  import { ROW_HEIGHT, visibleRange } from './visibleRange';

  interface Props {
    list: ListState;
    controls: ListControls;
    selectedId: number | null;
    /** The search words marked in senders and subjects. */
    highlightTerms: readonly string[];
    /** The sort in effect, so `relevance` only while the query has ranked text. */
    sort: SearchSort;
    ranked: boolean;
    onSort: (choice: SearchSort) => void;
    includeDeleted: boolean;
    onIncludeDeleted: (value: boolean) => void;
    empty: EmptyListDescription;
    onSearchAllFolders: () => void;
    /** Opens the selected message: called for a double-click on a row, or a click with openOnClick. */
    onOpen: () => void;
    /** A click on a row also opens it, as in the narrow layout. */
    openOnClick: boolean;
  }

  const {
    list,
    controls,
    selectedId,
    highlightTerms,
    sort,
    ranked,
    onSort,
    includeDeleted,
    onIncludeDeleted,
    empty,
    onSearchAllFolders,
    onOpen,
    openOnClick,
  }: Props = $props();

  const MOVE_KEYS: Record<string, ListMove> = {
    ArrowDown: 'next-message',
    ArrowUp: 'previous-message',
    Home: 'first-message',
    End: 'last-message',
    PageDown: 'page-down',
    PageUp: 'page-up',
  };

  let viewport = $state<HTMLDivElement>();
  let emptyState = $state<HTMLDivElement>();
  let showDeleted = $state<HTMLInputElement>();
  let scrollTop = $state(0);
  let viewportHeight = $state(0);
  let announcement = $state('');

  // Stable across refreshes, which keep the filter object of the list they replace.
  const listFilter = $derived(list.filter);
  const total = $derived(list.total ?? 0);
  const listEmpty = $derived(list.total === 0);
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
  const dateDirection = $derived(
    sort === 'newest' || sort === 'oldest' ? sort : 'none',
  );
  const senderSort = $derived(headerSortState('sender', sort));
  const subjectSort = $derived(headerSortState('subject', sort));
  const dateSort = $derived(headerSortState('date', sort));
  const activeDescendant = $derived(
    selectedId !== null && indices.some((i) => rowAt(i)?.id === selectedId)
      ? `message-row-${selectedId}`
      : undefined,
  );

  function rowAt(index: number) {
    return list.rowAt(index);
  }

  const listDate = (seconds: number | null) =>
    formatListDate(seconds, new Date());

  $effect(() => controls.showRows(range));

  $effect(() => {
    void listFilter;
    untrack(() => {
      if (list.total === undefined) return;
      announcement =
        list.total === 0 ? empty.text : describeMessageCount(list.total);
    });
  });

  // New messages shift the rows during indexing; the selected one stays where it is on screen.
  $effect(() => {
    void list;
    untrack(keepSelectionInPlace);
  });

  // A hidden viewport reads scrollTop 0 while the browser keeps its offset, so the offset is read back once shown.
  let shownBefore = false;
  $effect(() => {
    const shown = viewportHeight > 0;
    if (shown && !shownBefore) untrack(catchUpOnShow);
    shownBefore = shown;
  });

  let focusLost = false;

  // Before the DOM update, while the listbox or empty state that goes away still holds the focus.
  $effect.pre(() => {
    const turnsEmpty = listEmpty;
    untrack(() => {
      const leaving = turnsEmpty ? viewport : emptyState;
      focusLost = leaving?.contains(document.activeElement) ?? false;
    });
  });

  $effect(() => {
    void listEmpty;
    untrack(() => {
      if (!focusLost) return;
      focusLost = false;
      focus();
    });
  });

  /** A reset to the top that came while the list was hidden, where the element ignores it. */
  let topOnShow = false;

  // The selection can move while the list is hidden, as on the narrow message screen.
  function catchUpOnShow() {
    if (!viewport) return;
    if (topOnShow) {
      viewport.scrollTop = 0;
      topOnShow = false;
    }
    scrollTop = viewport.scrollTop;
    const index = controls.selectedIndex();
    if (index !== null) reveal(index);
  }

  // A scroll event can arrive after the list hid, before the height reports 0, so the element is asked directly.
  function followScroll() {
    if (viewport && viewport.clientHeight > 0) scrollTop = viewport.scrollTop;
  }

  export function resetScroll() {
    if (viewport) {
      viewport.scrollTop = 0;
      topOnShow = viewport.clientHeight === 0;
    }
    scrollTop = 0;
  }

  /** Focuses the list, else its empty state, else the first control of its pane. */
  export function focus() {
    (viewport ?? emptyState ?? showDeleted)?.focus();
  }

  function keepSelectionInPlace() {
    if (!viewport) return;
    const shift = controls.followSelectedRow();
    if (shift === 0 || listHidden()) return;
    viewport.scrollTop += (shift * ROW_HEIGHT) / geometry.ratio;
    scrollTop = viewport.scrollTop;
  }

  const listHidden = () => viewportHeight === 0;

  function reveal(index: number) {
    if (!viewport || listHidden()) return;
    const next = scrollTopForRow(
      index,
      { scrollTop, height: viewportHeight },
      geometry,
    );
    if (next === scrollTop) return;
    viewport.scrollTop = next;
    scrollTop = viewport.scrollTop;
  }

  function targetRow(event: MouseEvent) {
    return event.target instanceof Element
      ? event.target.closest<HTMLElement>('[data-message-id]')
      : null;
  }

  function click(event: MouseEvent) {
    const row = targetRow(event);
    if (!row) return;
    controls.select(Number(row.dataset.messageId), Number(row.dataset.index));
    if (openOnClick) onOpen();
  }

  // The clicks before it have already selected the row.
  function doubleClick(event: MouseEvent) {
    if (targetRow(event)) onOpen();
  }

  function keydown(event: KeyboardEvent) {
    const key = MOVE_KEYS[event.key];
    if (!key || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    void move(key);
  }

  /** Selects the row the move leads to and scrolls it into view. */
  export async function move(direction: ListMove) {
    const index = await controls.moveSelection(direction, pageRows);
    if (index !== undefined) reveal(index);
  }

  function tryAgain() {
    viewport?.focus();
    void controls.refreshList();
  }
</script>

{#snippet sortArrow(state: 'ascending' | 'descending' | undefined)}
  {#if state}
    <span aria-hidden="true">{state === 'ascending' ? '↑' : '↓'}</span>
  {/if}
{/snippet}

<div
  class="list"
  aria-busy={list.busy}
  data-searching={list.searching ? 'true' : undefined}
  data-testid="message-pane"
>
  <div class="summary">
    {#if list.searching}
      <span class="muted" data-testid="list-searching">Searching…</span>
    {:else if list.total !== undefined}
      <span data-testid="message-count">
        {describeMessageCount(list.total)}
      </span>
    {/if}
    {#if list.hiddenDeleted > 0 && !list.searching}
      <span class="muted" data-testid="deleted-hidden">
        {list.hiddenDeleted} deleted hidden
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
  {#if list.error}
    <div class="error" role="alert">
      {#if list.error.kind === 'too-complex'}
        <span data-testid="list-error">
          This search is too complex. Use fewer terms.
        </span>
      {:else}
        <span data-testid="list-error">
          Search failed: {list.error.detail}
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
  <div class="columns muted" role="table" aria-label="Message columns">
    <div class="header-row" role="row">
      <span aria-hidden="true"></span>
      <span class="heading" role="columnheader" aria-sort={senderSort}>
        <button
          type="button"
          class="quiet compact"
          data-testid="sort-sender"
          aria-label={headerActionLabel('sender', sort)}
          onclick={() => onSort(sortAfterHeaderClick('sender', sort))}
        >
          From
          {@render sortArrow(senderSort)}
        </button>
      </span>
      <span class="heading" role="columnheader" aria-sort={subjectSort}>
        <button
          type="button"
          class="quiet compact"
          data-testid="sort-subject"
          aria-label={headerActionLabel('subject', sort)}
          onclick={() => onSort(sortAfterHeaderClick('subject', sort))}
        >
          Subject
          {@render sortArrow(subjectSort)}
        </button>
        {#if ranked}
          <button
            type="button"
            class="quiet compact"
            data-testid="sort-relevance"
            aria-pressed={sort === 'relevance'}
            onclick={() => onSort('relevance')}
          >
            Relevance
          </button>
        {/if}
      </span>
      <span class="date-heading" role="columnheader" aria-sort={dateSort}>
        <button
          type="button"
          class="quiet compact"
          data-testid="sort-date"
          data-direction={dateDirection}
          aria-label={headerActionLabel('date', sort)}
          onclick={() => onSort(sortAfterHeaderClick('date', sort))}
        >
          Date
          {@render sortArrow(dateSort)}
        </button>
      </span>
    </div>
  </div>
  {#if listEmpty}
    <div
      class="empty"
      role="group"
      aria-label="Messages"
      tabindex="-1"
      data-testid="list-empty-state"
      bind:this={emptyState}
    >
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
      data-focus-area="list"
      style:--row-height="{ROW_HEIGHT}px"
      bind:this={viewport}
      bind:clientHeight={viewportHeight}
      onscroll={followScroll}
      onclick={click}
      ondblclick={doubleClick}
      onkeydown={keydown}
    >
      <div class="spacer" style:height="{geometry.contentHeight}px">
        {#each indices as index (index)}
          {@const row = rowAt(index)}
          {@const offset = rowOffset(index, scrollTop, geometry)}
          {#if row}
            {@const sender = senderLabel(row)}
            {@const subject = subjectLabel(row.subject)}
            {@const status = rowStatus(row)}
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
              {#if status}
                <span class="visually-hidden">{status}, </span>
              {/if}
              <span class="flag">
                {#if row.isFlagged}
                  <svg
                    class="line-icon"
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
                dir="auto"
                title={sender}
              >
                <MarkedText
                  segments={highlightSegments(sender, highlightTerms)}
                />
              </span>
              <span class="subject-cell" data-testid="row-subject-cell">
                <span
                  class="subject"
                  data-testid="row-subject"
                  dir="auto"
                  title={subject}
                >
                  <MarkedText
                    segments={highlightSegments(subject, highlightTerms)}
                  />
                </span>
                {#if row.hasAttachment}
                  <svg
                    class="line-icon marker"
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
                {#if row.locationCount > 1}
                  <span
                    class="copies copies-words muted visually-hidden"
                    data-testid="row-locations"
                  >
                    {countLabel(row.locationCount, 'copy', 'copies')}
                  </span>
                  <span
                    class="copies copies-short muted"
                    aria-hidden="true"
                    data-testid="row-locations-short"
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
    container: message-list / inline-size;
  }

  .summary,
  .error {
    display: flex;
    flex: none;
    gap: 0.75rem;
    align-items: center;
    padding: 0.25rem 0.5rem;
  }

  .summary {
    flex-wrap: wrap;
  }

  .show-deleted {
    margin-left: auto;
  }

  .columns,
  .row {
    display: grid;
    grid-template-columns: 20px clamp(6rem, 25%, 12rem) minmax(0, 1fr) 11ch;
    column-gap: 0.25rem;
    align-items: center;
  }

  .subject-cell {
    display: flex;
    gap: 0.25rem;
    align-items: center;
    min-width: 0;
  }

  .subject {
    flex: 1 1 auto;
    min-width: 0;
  }

  .marker {
    flex: none;
  }

  .copies {
    flex: none;
    font-size: var(--text-xs);
  }

  /* In a narrow list the words would take the subject's room, so they show only to assistive technology there. */
  @container message-list (min-width: 480px) {
    .copies-words {
      position: static;
      width: auto;
      height: auto;
      overflow: visible;
      clip-path: none;
    }

    .copies-short {
      display: none;
    }
  }

  .columns {
    flex: none;
    padding: 0 0.5rem;
    overflow: hidden;
    scrollbar-gutter: stable;
    border-bottom: 1px solid var(--border);
    font-size: var(--text-sm);
  }

  .columns button[aria-pressed='true'] {
    color: var(--fg);
    font-weight: 600;
  }

  /* The header row adds no box, so its cells stay on the grid of the rows. */
  .header-row {
    display: contents;
  }

  .heading,
  .date-heading {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    min-width: 0;
  }

  /* Each label starts where its column's text starts in the rows. */
  .heading > button:first-child {
    padding-left: 0;
  }

  .date-heading {
    justify-content: flex-end;
  }

  .date-heading > button {
    padding-right: 0;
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
    user-select: none;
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

  /* The muted color has too little contrast on the dark mark background. */
  .row[data-deleted='true'] :global(mark) {
    color: var(--fg);
  }

  .empty {
    padding: 1rem;
  }

  .empty p {
    margin: 0 0 0.5rem;
  }
</style>
