<script lang="ts">
  import type { IndexReport } from '../../core/index/indexReport';
  import ModalDialog from '../dialog/ModalDialog.svelte';
  import { indexedFolderRows } from './indexDetails';
  import { describeIssue, summarizeIssues } from './indexText';

  interface Props {
    report?: IndexReport;
    reportError?: string;
    counts: ReadonlyMap<string, number> | undefined;
    /** Whether `counts` include deleted messages; undefined while there are none. */
    countsIncludeDeleted: boolean | undefined;
    open: boolean;
  }

  let {
    report,
    reportError,
    counts,
    countsIncludeDeleted,
    open = $bindable(),
  }: Props = $props();

  const problems = $derived(report ? summarizeIssues(report) : []);
  const rows = $derived(report ? indexedFolderRows(report, counts) : []);
</script>

<ModalDialog
  bind:open
  testId="index-details-dialog"
  heading="Index details"
  maxWidth="48rem"
>
  {#if reportError}
    <p data-testid="index-details-error" role="alert">
      The index details could not be loaded: {reportError}
    </p>
  {/if}
  {#if problems.length > 0}
    <ul data-testid="index-problems">
      {#each problems as { kind, count } (kind)}
        <li data-testid="index-problem" data-kind={kind}>
          {describeIssue(kind, count)}
        </li>
      {/each}
    </ul>
  {/if}
  {#if report}
    <!-- The table scrolls on its own, so the heading and Close stay in view. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <section
      class="folders"
      aria-label="Indexed folders"
      tabindex="0"
      data-testid="index-folders"
    >
      <table
        data-testid="index-details"
        data-include-deleted={countsIncludeDeleted}
      >
        <thead>
          <tr>
            <th scope="col">Folder</th>
            <th scope="col">Messages</th>
            <th scope="col">Problems</th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          {#each rows as row (row.folderPath)}
            <tr data-testid="index-folder" data-folder-path={row.folderPath}>
              <td class="folder-name" data-testid="index-folder-name">
                {row.folderPath.normalize('NFC')}
              </td>
              <td data-testid="index-folder-messages">{row.messages ?? ''}</td>
              <td data-testid="index-folder-problems">{row.problems}</td>
              <td data-testid="index-folder-state">
                {row.complete ? 'complete' : 'incomplete'}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </section>
  {/if}
  <form method="dialog">
    <button type="submit">Close</button>
  </form>
</ModalDialog>

<style>
  .folders {
    max-height: 50vh;
    overflow: auto;
  }

  /* Outside the box, where the sticky headings and the cell text cannot cover the ring. */
  .folders:focus-visible {
    outline-offset: 0;
  }

  /* The four headings alone must fit a 390 px wide window. */
  table {
    border-collapse: collapse;
    font-size: var(--text-sm);
  }

  th,
  td {
    padding: 0.25rem 0.5rem;
    text-align: left;
    border-bottom: 1px solid var(--border);
  }

  th:first-child,
  td:first-child {
    padding-left: 0;
  }

  th:last-child,
  td:last-child {
    padding-right: 0;
  }

  .folder-name {
    overflow-wrap: anywhere;
  }

  thead th {
    position: sticky;
    top: 0;
    background: var(--bg);
  }
</style>
