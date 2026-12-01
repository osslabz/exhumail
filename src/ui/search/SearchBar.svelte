<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import type { QueryWarning } from '../../core/query/ast';
  import { debounce } from '../timing';
  import { describeQueryWarning, SEARCH_DEBOUNCE_MS } from './searchWarnings';

  interface Props {
    query: string;
    onQuery: (text: string) => void;
    /** The selected folder's name, or null while the search covers all folders. */
    scopeName: string | null;
    onClearScope: () => void;
    warnings: QueryWarning[];
  }

  const { query, onQuery, scopeName, onClearScope, warnings }: Props = $props();

  let text = $state(untrack(() => query));
  let lastEmitted = untrack(() => query);
  let input: HTMLInputElement;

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

  function submit(event: SubmitEvent) {
    event.preventDefault();
    emitLater.cancel();
    emit(text);
  }
</script>

<form class="search" role="search" onsubmit={submit}>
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
      oninput={() => emitLater(text)}
    />
  </div>
  {#if warnings.length > 0}
    <ul class="warnings" data-testid="search-warnings">
      {#each warnings as warning, index (index)}
        <li data-testid="search-warning">{describeQueryWarning(warning)}</li>
      {/each}
    </ul>
  {/if}
</form>

<style>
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
