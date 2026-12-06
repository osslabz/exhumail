<script lang="ts">
  import { untrack } from 'svelte';
  import type { FolderOption } from '../archive/folderOptions';
  import {
    EMPTY_QUERY_FORM,
    formFromQuery,
    formToAst,
    formToQuery,
    withinTermLimit,
    type QueryForm,
  } from './queryForm';

  interface Props {
    /** The search box text when the panel opens; later edits arrive through `sync`. */
    query: string;
    onQuery: (text: string) => void;
    folders: FolderOption[];
    folderPath: string | null;
    onFolder: (path: string | null) => void;
    onClose: () => void;
    onSearch: () => void;
    open: boolean;
    /** The list's result count, or null while it is not known. */
    resultCount: string | null;
  }

  const {
    query,
    onQuery,
    folders,
    folderPath,
    onFolder,
    onClose,
    onSearch,
    open,
    resultCount,
  }: Props = $props();

  let form = $state<QueryForm>(untrack(() => formFromQuery(query)));
  let firstField: HTMLInputElement;

  const ast = $derived(formToAst(form));
  const queryText = $derived(formToQuery(form));
  const tooManyTerms = $derived(!withinTermLimit(ast));

  export function focusFirstField() {
    firstField.focus();
  }

  /** Follows an edit of the search box. */
  export function sync(text: string) {
    form = formFromQuery(text);
  }

  // A checkbox fires input before the bind updates the form; change fires after.
  function formChanged(event: Event) {
    if (event.target instanceof HTMLSelectElement || tooManyTerms) return;
    onQuery(queryText);
  }

  function clear() {
    form = { ...EMPTY_QUERY_FORM };
    onQuery('');
  }

  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (
      event.key === 'Enter' &&
      event.target instanceof HTMLInputElement
    ) {
      event.preventDefault();
      if (!tooManyTerms) onSearch();
    }
  }
</script>

<div
  id="advanced-search"
  class="panel"
  role="dialog"
  aria-label="Search options"
  tabindex="-1"
  data-testid="advanced-search"
  data-focus-area="text-field"
  hidden={!open}
  oninput={formChanged}
  onchange={formChanged}
  onkeydown={keydown}
>
  <label class="row">
    <span>From</span>
    <input
      type="text"
      data-testid="adv-from"
      bind:this={firstField}
      bind:value={form.from}
    />
  </label>
  <label class="row">
    <span>To</span>
    <input type="text" data-testid="adv-to" bind:value={form.to} />
  </label>
  <label class="row">
    <span>Subject</span>
    <input type="text" data-testid="adv-subject" bind:value={form.subject} />
  </label>
  <label class="row">
    <span>Has the words</span>
    <input type="text" data-testid="adv-words" bind:value={form.words} />
  </label>
  <label class="row">
    <span>Does not have</span>
    <input type="text" data-testid="adv-exclude" bind:value={form.exclude} />
  </label>
  {#if tooManyTerms}
    <p class="problem" role="alert" data-testid="adv-too-many">
      Too many search terms. Remove some to search.
    </p>
  {/if}
  <div class="row">
    <span>Date</span>
    <span class="dates">
      <input
        type="date"
        aria-label="Date from"
        data-testid="adv-date-from"
        bind:value={form.dateFrom}
      />
      to
      <input
        type="date"
        aria-label="Date to"
        data-testid="adv-date-to"
        bind:value={form.dateTo}
      />
    </span>
  </div>
  <div class="row">
    <label for="adv-folder-select">Search in</label>
    <select
      id="adv-folder-select"
      data-testid="adv-folder"
      value={folderPath ?? ''}
      onchange={(event) => onFolder(event.currentTarget.value || null)}
    >
      <option value="">All folders</option>
      {#each folders as folder (folder.value)}
        <option value={folder.value}>{folder.label}</option>
      {/each}
    </select>
  </div>
  <fieldset class="row">
    <legend>Only messages</legend>
    <label>
      <input
        type="checkbox"
        data-testid="adv-attachment"
        bind:checked={form.attachment}
      />
      with attachments
    </label>
    <label>
      <input
        type="checkbox"
        data-testid="adv-unread"
        bind:checked={form.unread}
      />
      unread
    </label>
    <label>
      <input
        type="checkbox"
        data-testid="adv-flagged"
        bind:checked={form.flagged}
      />
      flagged
    </label>
    <label>
      <input
        type="checkbox"
        data-testid="adv-deleted"
        bind:checked={form.deleted}
      />
      deleted
    </label>
  </fieldset>
  <div class="row">
    <label for="adv-query-text">Query</label>
    <output id="adv-query-text" aria-live="off" data-testid="adv-query">
      {queryText || '(empty)'}
    </output>
  </div>
  <div class="footer">
    <div class="row">
      <span>Results</span>
      <span data-testid="adv-count">{resultCount ?? ''}</span>
    </div>
    <div class="actions">
      <button type="button" data-testid="adv-clear" onclick={clear}>
        Clear
      </button>
      <button
        type="button"
        class="primary"
        data-testid="adv-search"
        disabled={tooManyTerms}
        onclick={onSearch}
      >
        Search
      </button>
    </div>
  </div>
</div>

<style>
  .panel {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    box-sizing: border-box;
    /* Room for the bars, a warning and two list rows at 720 x 450; 8rem keeps it usable when shorter. */
    max-height: max(8rem, calc(100vh - 18.5rem));
    max-height: max(8rem, calc(100dvh - 18.5rem));
    overflow-y: auto;
    margin-top: 0.25rem;
    padding: 0.75rem 0.75rem 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--pane);
  }

  .panel[hidden] {
    display: none;
  }

  .row {
    display: grid;
    grid-template-columns: minmax(0, 8rem) minmax(0, 1fr);
    gap: 0.5rem;
    align-items: center;
    margin: 0;
    padding: 0;
    border: 0;
  }

  legend {
    width: 8rem;
    padding: 0;
  }

  fieldset.row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
  }

  fieldset label {
    display: inline-flex;
    gap: 0.25rem;
    align-items: center;
  }

  .dates {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
  }

  output {
    font-family: ui-monospace, monospace;
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
  }

  .problem {
    margin: 0;
    font-weight: 600;
  }

  /* Keeps the count and the buttons in view while the fields above them scroll. */
  .footer {
    position: sticky;
    bottom: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.5rem 0 0.75rem;
    border-top: 1px solid var(--border);
    background: var(--pane);
  }

  .actions {
    display: flex;
    gap: 0.5rem;
    justify-content: flex-end;
  }
</style>
