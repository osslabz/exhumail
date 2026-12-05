<script lang="ts">
  import type { IndexProgress } from '../../core/index/types';
  import { countLabel } from '../text/countLabel';
  import type { IndexState } from './indexState';
  import {
    describeOpenFailure,
    describeProgress,
    describeWriteFailure,
  } from './indexText';

  interface Props {
    state: IndexState;
    progress?: IndexProgress;
    problemCount: number;
    hasDetails: boolean;
    onCancel: () => void;
    onResume: () => void;
    onRetry: () => void;
    onShowDetails: () => void;
  }

  // Named apart from the prop, which would hide the $state rune.
  const {
    state: indexState,
    progress,
    problemCount,
    hasDetails,
    onCancel,
    onResume,
    onRetry,
    onShowDetails,
  }: Props = $props();

  let cancelPressed = false;
  let resumeButton = $state<HTMLButtonElement>();
  let retryButton = $state<HTMLButtonElement>();
  let detailsButton = $state<HTMLButtonElement>();

  function cancel() {
    cancelPressed = true;
    onCancel();
  }

  // The Cancel button goes away when the run ends, and its focus would fall back to the page.
  $effect(() => {
    if (indexState.kind === 'running' || !cancelPressed) return;
    cancelPressed = false;
    // Focus the user moved while the run wound down stays where they put it.
    const { activeElement } = document;
    if (activeElement !== null && activeElement !== document.body) return;
    (resumeButton ?? retryButton ?? detailsButton)?.focus();
  });
</script>

<!-- Progress changes often, so only the final status and errors are announced. -->
<span role="status">
  {#if indexState.kind === 'running'}
    <span class="progress-text" data-testid="index-progress" aria-live="off">
      {progress ? describeProgress(progress) : 'Indexing…'}
      <progress
        max={progress?.archive.bytesTotal}
        value={progress && progress.archive.bytesTotal > 0
          ? progress.archive.bytesRead
          : undefined}
      ></progress>
    </span>
  {:else if indexState.kind === 'complete'}
    <span data-testid="index-status">Index complete.</span>
  {:else if indexState.kind === 'canceled'}
    <span data-testid="index-status">Indexing canceled.</span>
  {:else if indexState.kind === 'locked'}
    <span data-testid="index-error">
      Close Exhumail in the other tab, then reload this page.
    </span>
  {:else if indexState.kind === 'newer-schema'}
    <span data-testid="index-error">
      This index was written by a newer version of Exhumail.
    </span>
  {:else if indexState.kind === 'write-failed'}
    <span data-testid="index-error">
      {describeWriteFailure(indexState.reason)}
    </span>
  {:else if indexState.kind === 'open-failed'}
    <span data-testid="index-error">
      {describeOpenFailure(indexState.reason)}
    </span>
  {:else if indexState.kind === 'failed'}
    <span data-testid="index-error">Indexing failed: {indexState.reason}</span>
  {/if}
</span>
{#if indexState.kind === 'running'}
  <button
    type="button"
    class="compact"
    data-testid="cancel-index"
    onclick={cancel}
  >
    Cancel
  </button>
{:else if indexState.kind === 'canceled' || indexState.kind === 'write-failed'}
  <button
    type="button"
    class="compact"
    data-testid="resume-index"
    bind:this={resumeButton}
    onclick={onResume}
  >
    Resume indexing
  </button>
{:else if indexState.kind === 'failed'}
  <button
    type="button"
    class="compact"
    data-testid="retry-index"
    bind:this={retryButton}
    onclick={onRetry}
  >
    Try again
  </button>
{/if}
{#if problemCount > 0}
  <span data-testid="index-problem-count">
    {countLabel(problemCount, 'problem', 'problems')}
  </span>
{/if}
{#if hasDetails}
  <button
    type="button"
    class="compact"
    data-testid="open-index-details"
    bind:this={detailsButton}
    onclick={onShowDetails}
  >
    Index details
  </button>
{/if}

<style>
  /* A folder name can run long without a place to break the line. */
  .progress-text {
    overflow-wrap: anywhere;
  }
</style>
