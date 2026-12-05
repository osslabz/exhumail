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

  const {
    state,
    progress,
    problemCount,
    hasDetails,
    onCancel,
    onResume,
    onRetry,
    onShowDetails,
  }: Props = $props();
</script>

<!-- Progress changes often, so only the final status and errors are announced. -->
<span role="status">
  {#if state.kind === 'running'}
    <span class="progress-text" data-testid="index-progress" aria-live="off">
      {progress ? describeProgress(progress) : 'Indexing…'}
      <progress
        max={progress?.archive.bytesTotal}
        value={progress && progress.archive.bytesTotal > 0
          ? progress.archive.bytesRead
          : undefined}
      ></progress>
    </span>
  {:else if state.kind === 'complete'}
    <span data-testid="index-status">Index complete.</span>
  {:else if state.kind === 'cancelled'}
    <span data-testid="index-status">Indexing cancelled.</span>
  {:else if state.kind === 'locked'}
    <span data-testid="index-error">
      Close Exhumail in the other tab, then reload this page.
    </span>
  {:else if state.kind === 'newer-schema'}
    <span data-testid="index-error">
      This index was written by a newer version of Exhumail.
    </span>
  {:else if state.kind === 'write-failed'}
    <span data-testid="index-error">{describeWriteFailure(state.reason)}</span>
  {:else if state.kind === 'open-failed'}
    <span data-testid="index-error">{describeOpenFailure(state.reason)}</span>
  {:else if state.kind === 'failed'}
    <span data-testid="index-error">Indexing failed: {state.reason}</span>
  {/if}
</span>
{#if state.kind === 'running'}
  <button
    type="button"
    class="compact"
    data-testid="cancel-index"
    onclick={onCancel}
  >
    Cancel
  </button>
{:else if state.kind === 'cancelled' || state.kind === 'write-failed'}
  <button
    type="button"
    class="compact"
    data-testid="resume-index"
    onclick={onResume}
  >
    Resume indexing
  </button>
{:else if state.kind === 'failed'}
  <button
    type="button"
    class="compact"
    data-testid="retry-index"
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
