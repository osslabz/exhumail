<script lang="ts">
  import type { IndexReport } from '../../core/index/indexReport';
  import { describeIssue, summarizeIssues } from './indexText';

  interface Props {
    report?: IndexReport;
    reportError?: string;
    open: boolean;
  }

  let { report, reportError, open = $bindable() }: Props = $props();

  let dialog: HTMLDialogElement;

  // The browser closes the dialog itself on Escape and on the Close button.
  $effect(() => {
    if (open && !dialog.open) dialog.showModal();
  });

  const problems = $derived(report ? summarizeIssues(report) : []);
</script>

<dialog
  bind:this={dialog}
  data-testid="index-details-dialog"
  onclose={() => (open = false)}
>
  <h2>Index details</h2>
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
        {#each report.sources as source (source.path)}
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
  {/if}
  <form method="dialog">
    <button type="submit">Close</button>
  </form>
</dialog>

<style>
  dialog {
    max-width: min(48rem, 90vw);
    max-height: 80vh;
    overflow: auto;
    color: var(--fg);
    background: var(--bg);
    border: 1px solid var(--border);
  }

  dialog::backdrop {
    background: var(--backdrop);
  }

  h2 {
    margin-top: 0;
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
</style>
