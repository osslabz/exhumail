<script lang="ts">
  import {
    exceedsMemoryModeLimit,
    type ScanResult,
  } from '../../core/archive/model';
  import { describeScan } from './describeScan';
  import { formatBytes } from './formatBytes';
  import FolderTree from './FolderTree.svelte';
  import ArchiveLayout from '../layout/ArchiveLayout.svelte';
  import {
    DEFAULT_LAYOUT,
    LAYOUT_KEY,
    parseLayout,
    toggleCollapsed,
    type PaneLayout,
  } from '../layout/paneLayout';
  import StatusBar from '../layout/StatusBar.svelte';
  import {
    browserPreferenceStore,
    readPreference,
    writePreference,
  } from '../preferences/preferences';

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

  const preferenceStore = browserPreferenceStore();
  let layout = $state<PaneLayout>(
    readPreference(preferenceStore, LAYOUT_KEY, parseLayout) ?? DEFAULT_LAYOUT,
  );

  function changeLayout(next: PaneLayout, persist = true) {
    layout = next;
    if (persist) writePreference(preferenceStore, LAYOUT_KEY, next);
  }

  const showMemoryWarning = $derived(
    storageMode === 'memory' &&
      !indexInMemoryConfirmed &&
      exceedsMemoryModeLimit(scan.counts),
  );
</script>

<ArchiveLayout {layout} onLayout={changeLayout}>
  {#snippet topBar()}
    <div class="top-bar">
      <strong data-testid="archive-name">{scan.tree.name}</strong>
      <div class="search-slot"></div>
      <button
        type="button"
        data-testid="toggle-folders"
        aria-pressed={!layout.foldersCollapsed}
        onclick={() => changeLayout(toggleCollapsed(layout, 'folders'))}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
          <path d="M6 2.5v11" />
        </svg>
        <span class="visually-hidden">Folder pane</span>
      </button>
      <button
        type="button"
        data-testid="toggle-reader"
        aria-pressed={!layout.readerCollapsed}
        onclick={() => changeLayout(toggleCollapsed(layout, 'reader'))}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
          <path d="M10 2.5v11" />
        </svg>
        <span class="visually-hidden">Reading pane</span>
      </button>
      <button type="button" data-testid="close-archive" onclick={onclose}>
        Close
      </button>
    </div>
  {/snippet}
  {#snippet banner()}
    {#if showMemoryWarning}
      <p class="memory-warning" data-testid="memory-warning" role="alert">
        This archive has {formatBytes(scan.counts.mailboxBytes)} of mailboxes. This
        browser keeps the index in memory, and an archive this large may not fit.
        <button type="button" onclick={onconfirmmemory}>
          Index in memory anyway
        </button>
      </p>
    {/if}
  {/snippet}
  {#snippet folders()}
    <FolderTree root={scan.tree} />
  {/snippet}
  {#snippet list()}
    <p class="placeholder" data-testid="message-list-placeholder">
      Messages appear here once the archive is indexed.
    </p>
  {/snippet}
  {#snippet reader()}
    <p class="placeholder" data-testid="reader-placeholder">
      Select a message to read it.
    </p>
  {/snippet}
  {#snippet statusBar()}
    <StatusBar {storageMode} scanSummary={describeScan(scan.counts)} />
  {/snippet}
</ArchiveLayout>

<style>
  .top-bar {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    padding: 0.5rem 1rem;
  }

  .search-slot {
    flex: 1;
  }

  .top-bar button svg {
    display: block;
    width: 1rem;
    height: 1rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
  }

  .memory-warning {
    margin: 0;
    padding: 0.5rem 1rem;
    border-bottom: 1px solid var(--border);
  }

  .placeholder {
    margin: 0;
    padding: 1rem;
  }
</style>
