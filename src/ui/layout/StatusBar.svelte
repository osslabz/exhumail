<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { StorageMode } from '../../worker/api';
  import { describeStorageMode } from '../storage/storageModeText';

  interface Props {
    storageMode: StorageMode;
    scanSummary?: string;
    index: Snippet;
    storageUsage: Snippet;
  }

  const { storageMode, scanSummary, index, storageUsage }: Props = $props();
</script>

<footer class="muted" data-testid="status-bar">
  <div class="index">{@render index()}</div>
  <div class="facts">
    {@render storageUsage()}
    <span data-testid="storage-mode" data-mode={storageMode}>
      {describeStorageMode(storageMode)}
    </span>
    {#if scanSummary !== undefined}
      <span data-testid="scan-summary">{scanSummary}</span>
    {/if}
  </div>
</footer>

<style>
  footer {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    justify-content: space-between;
    padding: 0.25rem 1rem;
    font-size: var(--text-xs);
  }

  .index,
  .facts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    align-items: center;
  }
</style>
