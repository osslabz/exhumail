<script lang="ts">
  import type { IndexProgress } from '../../core/index/types';
  import { countLabel } from '../text/countLabel';
  import type { IndexState } from './indexState';
  import { describeOpenFailure, describeProgress } from './indexText';

  interface Props {
    state: IndexState;
    progress?: IndexProgress;
    problemCount: number;
    hasDetails: boolean;
    oncancel: () => void;
    onresume: () => void;
    onretry: () => void;
    onshowdetails: () => void;
  }

  const {
    state,
    progress,
    problemCount,
    hasDetails,
    oncancel,
    onresume,
    onretry,
    onshowdetails,
  }: Props = $props();
</script>

<!-- Progress changes often, so only the final status and errors are announced. -->
<span role="status">
  {#if state.kind === 'running'}
    <span data-testid="index-progress" aria-live="off">
      {progress ? describeProgress(progress) : 'Indexing…'}
      <progress
        max={progress?.total.bytesTotal}
        value={progress && progress.total.bytesTotal > 0
          ? progress.total.bytesRead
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
    <span data-testid="index-error">
      The index could not be saved: {state.reason}. Free some disk space, then
      resume indexing.
    </span>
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
    onclick={oncancel}
  >
    Cancel
  </button>
{:else if state.kind === 'cancelled' || state.kind === 'write-failed'}
  <button
    type="button"
    class="compact"
    data-testid="resume-index"
    onclick={onresume}
  >
    Resume indexing
  </button>
{:else if state.kind === 'failed'}
  <button
    type="button"
    class="compact"
    data-testid="retry-index"
    onclick={onretry}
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
    onclick={onshowdetails}
  >
    Index details
  </button>
{/if}
