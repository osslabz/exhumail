<script lang="ts">
  import type { IndexReport } from '../../core/index/indexReport';
  import ModalDialog from '../dialog/ModalDialog.svelte';
  import { describeIssue, summarizeIssues } from './indexText';

  interface Props {
    report?: IndexReport;
    reportError?: string;
    open: boolean;
  }

  let { report, reportError, open = $bindable() }: Props = $props();

  const problems = $derived(report ? summarizeIssues(report) : []);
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
      <table data-testid="index-details">
        <thead>
          <tr>
            <th scope="col">Folder</th>
            <th scope="col">Messages</th>
            <th scope="col">Problems</th>
            <th scope="col">State</th>
          </tr>
        </thead>
        <tbody>
          {#each report.mailboxes as source (source.path)}
            <tr data-testid="index-source" data-path={source.path}>
              <td data-testid="index-source-folder">
                {source.folderPath.normalize('NFC')}
              </td>
              <td data-testid="index-source-messages">{source.messages}</td>
              <td data-testid="index-source-problems">
                {source.issues.reduce((sum, { count }) => sum + count, 0)}
              </td>
              <td data-testid="index-source-state">
                {source.complete ? 'complete' : 'incomplete'}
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

  table {
    border-collapse: collapse;
  }

  th,
  td {
    padding: 0.25rem 0.75rem;
    text-align: left;
    border-bottom: 1px solid var(--border);
  }

  thead th {
    position: sticky;
    top: 0;
    background: var(--bg);
  }
</style>
