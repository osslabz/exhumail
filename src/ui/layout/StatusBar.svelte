<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    storageMode: string;
    scanSummary?: string;
    index: Snippet;
    storageUsage: Snippet;
  }

  const { storageMode, scanSummary, index, storageUsage }: Props = $props();
</script>

<footer data-testid="status-bar">
  <div class="index">{@render index()}</div>
  <div class="facts">
    {@render storageUsage()}
    <span data-testid="storage-mode">{storageMode}</span>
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
    color: var(--muted);
  }

  .index,
  .facts {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
    align-items: center;
  }
</style>
