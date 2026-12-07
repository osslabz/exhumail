<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import type { QueryWarning } from '../../core/query/ast';
  import type { FolderOption } from '../archive/folderOptions';
  import { debounce } from '../timing';
  import { tooltip } from '../tooltip/tooltip';
  import AdvancedSearch from './AdvancedSearch.svelte';
  import { describeQueryWarning, SEARCH_DEBOUNCE_MS } from './searchWarnings';

  interface Props {
    query: string;
    onQuery: (text: string) => void;
    /** The selected folder's name, or null while the search covers all folders. */
    scopeName: string | null;
    onClearScope: () => void;
    warnings: QueryWarning[];
    folders: FolderOption[];
    folderPath: string | null;
    onFolder: (path: string | null) => void;
    onFocusList: () => void;
    resultCount: string | null;
  }

  const {
    query,
    onQuery,
    scopeName,
    onClearScope,
    warnings,
    folders,
    folderPath,
    onFolder,
    onFocusList,
    resultCount,
  }: Props = $props();

  let text = $state(untrack(() => query));
  let lastEmitted = untrack(() => query);
  let input: HTMLInputElement;
  let search: HTMLElement;
  let optionsOpen = $state(false);
  let panel = $state<{
    sync(text: string): void;
    focusFirstField(): void;
  }>();

  function emit(value: string) {
    lastEmitted = value;
    onQuery(value);
  }

  const emitLater = debounce(emit, SEARCH_DEBOUNCE_MS);
  onDestroy(() => emitLater.cancel());

  function searchNow() {
    emitLater.cancel();
    emit(text);
  }

  // A query set from elsewhere replaces what was typed.
  $effect(() => {
    if (query !== lastEmitted) {
      emitLater.cancel();
      lastEmitted = query;
      text = query;
    }
  });

  export function focus() {
    input.focus();
  }

  export function focusAndSelect() {
    input.focus();
    input.select();
  }

  function typed() {
    emitLater(text);
    panel?.sync(text);
  }

  function fromPanel(value: string) {
    text = value;
    emitLater(value);
  }

  async function openOptions() {
    optionsOpen = true;
    panel?.sync(text);
    await tick();
    panel?.focusFirstField();
  }

  function closeOptions() {
    optionsOpen = false;
    input.focus();
  }

  function searchFromOptions() {
    optionsOpen = false;
    searchNow();
    onFocusList();
  }

  // A search still waiting for the debounce would replace the list after it took focus.
  function leaveForList() {
    emitLater.cancel();
    if (text !== lastEmitted) emit(text);
    onFocusList();
  }

  function keydown(event: KeyboardEvent) {
    // The input method owns these keys while it composes (it picks candidates with ArrowDown).
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      // Chromium would also clear a search field.
      event.preventDefault();
      if (optionsOpen) closeOptions();
      else leaveForList();
    } else if (
      event.key === 'ArrowDown' &&
      event.target === input &&
      !event.altKey
    ) {
      event.preventDefault();
      leaveForList();
    }
  }

  // A click elsewhere closes the panel and leaves focus where the click puts it.
  $effect(() => {
    if (!optionsOpen) return;
    const close = (event: PointerEvent) => {
      if (!search.contains(event.target as Node)) optionsOpen = false;
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    searchNow();
  }
</script>

<div class="search" bind:this={search}>
  <form role="search" onsubmit={submit}>
    <div class="box" data-testid="search-box">
      <svg class="magnifier line-icon" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="7" cy="7" r="4.5" />
        <path d="M10.5 10.5L14 14" />
      </svg>
      <span class="scope">
        <span data-testid="search-scope">{scopeName ?? 'All folders'}</span>
        {#if scopeName !== null}
          <button
            type="button"
            class="clear"
            data-testid="clear-scope"
            aria-label="Search all folders"
            use:tooltip
            onclick={onClearScope}
          >
            <svg class="line-icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        {/if}
      </span>
      <input
        type="search"
        data-testid="search-input"
        data-focus-area="search"
        placeholder="Search mail"
        aria-label="Search mail"
        bind:this={input}
        bind:value={text}
        oninput={typed}
        onkeydown={keydown}
      />
      <button
        type="button"
        class="icon quiet"
        data-testid="advanced-search-toggle"
        aria-label="Search options"
        use:tooltip
        aria-expanded={optionsOpen}
        aria-controls="advanced-search"
        onclick={() => (optionsOpen ? closeOptions() : openOptions())}
        onkeydown={keydown}
      >
        <svg class="line-icon" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 4.5h12M2 11.5h12" />
          <circle cx="10" cy="4.5" r="1.75" />
          <circle cx="6" cy="11.5" r="1.75" />
        </svg>
      </button>
    </div>
    <!-- Always present, so a warning that appears is announced. -->
    <div role="status" aria-label="Search warnings">
      {#if warnings.length > 0}
        <ul class="warnings" data-testid="search-warnings">
          {#each warnings as warning, index (index)}
            <li data-testid="search-warning">
              {describeQueryWarning(warning)}
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </form>
  <AdvancedSearch
    bind:this={panel}
    query={text}
    onQuery={fromPanel}
    {folders}
    {folderPath}
    {onFolder}
    onClose={closeOptions}
    onSearch={searchFromOptions}
    open={optionsOpen}
    {resultCount}
  />
</div>

<style>
  .search {
    flex: 1;
    min-width: 0;
  }

  .box {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    box-sizing: border-box;
    min-height: var(--search-box-height);
    padding: 0 0.25rem 0 0.625rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg);
  }

  .box:focus-within {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }

  .magnifier,
  .clear svg {
    flex: none;
  }

  .magnifier {
    color: var(--muted);
  }

  .scope {
    display: inline-flex;
    flex: none;
    align-items: center;
    max-width: 14rem;
    padding: 0.05rem 0.375rem 0.05rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-chip);
    background: var(--pane);
    font-size: var(--text-xs);
    white-space: nowrap;
  }

  .scope span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .clear {
    flex: none;
    min-height: 0;
    margin-left: 0.25rem;
    padding: 0.125rem;
    border: 0;
    background: none;
    color: var(--muted);
  }

  .clear:hover {
    background: var(--control-hover);
    color: var(--fg);
  }

  .box input {
    flex: 1;
    min-width: 0;
    min-height: 0;
    padding: 0;
    border: 0;
    background: none;
    outline: none;
    font-size: var(--text-md);
  }

  [aria-expanded='true'] {
    background: var(--control-hover);
  }

  .warnings {
    margin: 0.25rem 0 0;
    padding: 0.25rem 0.5rem;
    border: 1px solid var(--border);
    background: var(--pane);
    font-size: var(--text-sm);
    list-style: none;
  }
</style>
