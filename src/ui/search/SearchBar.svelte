<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import type { QueryWarning } from '../../core/query/ast';
  import type { FolderOption } from '../archive/folderOptions';
  import { debounce } from '../timing';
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

  function closeOptions(focusList: boolean) {
    optionsOpen = false;
    if (focusList) {
      emitLater.cancel();
      emit(text);
      onFocusList();
    } else {
      input.focus();
    }
  }

  function keydown(event: KeyboardEvent) {
    // The input method owns these keys while it composes (it picks candidates with ArrowDown).
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      // Chromium would also clear a search field.
      event.preventDefault();
      if (optionsOpen) closeOptions(false);
      else onFocusList();
    } else if (
      event.key === 'ArrowDown' &&
      event.target === input &&
      !event.altKey
    ) {
      event.preventDefault();
      onFocusList();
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
    emitLater.cancel();
    emit(text);
  }
</script>

<div class="search" bind:this={search}>
  <form role="search" onsubmit={submit}>
    <div class="box">
      <span class="scope">
        <span data-testid="search-scope">{scopeName ?? 'All folders'}</span>
        {#if scopeName !== null}
          <button
            type="button"
            class="clear"
            data-testid="clear-scope"
            aria-label="Search all folders"
            onclick={onClearScope}
          >
            ×
          </button>
        {/if}
      </span>
      <input
        type="search"
        data-testid="search-input"
        placeholder="Search mail"
        aria-label="Search mail"
        bind:this={input}
        bind:value={text}
        oninput={typed}
        onkeydown={keydown}
      />
      <button
        type="button"
        class="options"
        data-testid="advanced-search-toggle"
        aria-label="Show search options"
        aria-expanded={optionsOpen}
        aria-controls="advanced-search"
        onclick={() => (optionsOpen ? closeOptions(false) : openOptions())}
        onkeydown={keydown}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2 4.5h12M2 11.5h12" />
          <circle cx="10" cy="4.5" r="1.75" />
          <circle cx="6" cy="11.5" r="1.75" />
        </svg>
      </button>
    </div>
    {#if warnings.length > 0}
      <ul class="warnings" data-testid="search-warnings">
        {#each warnings as warning, index (index)}
          <li data-testid="search-warning">{describeQueryWarning(warning)}</li>
        {/each}
      </ul>
    {/if}
  </form>
  <AdvancedSearch
    bind:this={panel}
    query={text}
    onQuery={fromPanel}
    {folders}
    {folderPath}
    {onFolder}
    onClose={closeOptions}
    open={optionsOpen}
    {resultCount}
  />
</div>

<style>
  .options svg {
    display: block;
    width: 1rem;
    height: 1rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
  }

  .search {
    position: relative;
    flex: 1;
    min-width: 0;
  }

  .box {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }

  .scope {
    display: inline-flex;
    flex: none;
    align-items: center;
    max-width: 14rem;
    padding: 0.15rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: 1rem;
    background: var(--pane);
    font-size: 0.85rem;
    white-space: nowrap;
  }

  .scope span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .clear {
    flex: none;
    margin-left: 0.25rem;
    padding: 0 0.25rem;
    border: 0;
    background: none;
    color: inherit;
    cursor: pointer;
  }

  input {
    flex: 1;
    min-width: 0;
  }

  .warnings {
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    z-index: 1;
    margin: 0.25rem 0 0;
    padding: 0.25rem 0.5rem;
    border: 1px solid var(--border);
    background: var(--pane);
    font-size: 0.85rem;
    list-style: none;
  }
</style>
