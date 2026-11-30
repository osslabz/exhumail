<script lang="ts">
  import {
    exceedsMemoryModeLimit,
    type ScanResult,
  } from '../../core/archive/model';
  import { describeScan } from './describeScan';
  import { formatBytes } from './formatBytes';
  import FolderTree from './FolderTree.svelte';

  interface Props {
    scan: ScanResult;
    storageMode: 'opfs-sahpool' | 'memory';
    indexInMemoryConfirmed: boolean;
    onconfirmmemory: () => void;
    onclose: () => void;
  }

  const {
    scan,
    storageMode,
    indexInMemoryConfirmed,
    onconfirmmemory,
    onclose,
  }: Props = $props();

  const showMemoryWarning = $derived(
    storageMode === 'memory' &&
      !indexInMemoryConfirmed &&
      exceedsMemoryModeLimit(scan.counts),
  );
</script>

<div class="archive">
  <header>
    <strong data-testid="archive-name">{scan.tree.name}</strong>
    <span data-testid="scan-summary">{describeScan(scan.counts)}</span>
    <button type="button" data-testid="close-archive" onclick={onclose}>
      Close
    </button>
  </header>
  {#if showMemoryWarning}
    <p class="memory-warning" data-testid="memory-warning" role="alert">
      This archive has {formatBytes(scan.counts.mailboxBytes)} of mailboxes. This
      browser keeps the index in memory, and an archive this large may not fit.
      <button type="button" onclick={onconfirmmemory}>
        Index in memory anyway
      </button>
    </p>
  {/if}
  <nav aria-label="Folders"><FolderTree root={scan.tree} /></nav>
  <section data-testid="message-list-placeholder">
    Messages appear here once the archive is indexed.
  </section>
  <section data-testid="reader-placeholder">
    Select a message to read it.
  </section>
</div>

<style>
  .archive {
    display: grid;
    grid-template-columns: minmax(12rem, 1fr) minmax(0, 2fr) minmax(0, 3fr);
    grid-template-rows: auto 1fr;
  }

  header {
    grid-column: 1 / -1;
    display: flex;
    gap: 1rem;
    align-items: center;
    padding: 0.5rem 1rem;
    border-bottom: 1px solid var(--border);
  }

  header button {
    margin-left: auto;
  }

  .memory-warning {
    grid-column: 1 / -1;
    margin: 0;
    padding: 0.5rem 1rem;
    border-bottom: 1px solid var(--border);
  }

  nav,
  section {
    padding: 1rem;
    border-right: 1px solid var(--border);
  }

  nav {
    overflow: auto;
  }
</style>
