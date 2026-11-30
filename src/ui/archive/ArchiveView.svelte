<script lang="ts">
  import * as Comlink from 'comlink';
  import { onMount, untrack } from 'svelte';
  import {
    exceedsMemoryModeLimit,
    type ScanResult,
  } from '../../core/archive/model';
  import { describeError } from '../../core/errors';
  import type { IndexReport } from '../../core/index/indexReport';
  import type { IndexProgress } from '../../core/index/types';
  import type { AppWorkerApi } from '../../worker/api';
  import { requestPersistenceOnce } from '../storage/persistence';
  import { throttle } from '../timing';
  import { describeScan } from './describeScan';
  import IndexDetailsDialog from './IndexDetailsDialog.svelte';
  import IndexStatus from './IndexStatus.svelte';
  import type { IndexState } from './indexState';
  import { summarizeIssues } from './indexText';
  import StorageUsage from './StorageUsage.svelte';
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

  const PROGRESS_INTERVAL_MS = 100;

  interface Props {
    worker: Comlink.Remote<AppWorkerApi>;
    archiveId: string;
    scan: ScanResult;
    storageMode: 'opfs-sahpool' | 'memory';
    indexInMemoryConfirmed: boolean;
    onconfirmmemory: () => void;
    onclose: () => void;
  }

  const {
    worker,
    archiveId,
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

  let indexState = $state<IndexState>({ kind: 'idle' });
  let progress = $state<IndexProgress>();
  let report = $state<IndexReport>();
  let indexOpened = $state(false);
  let storageRefresh = $state(0);
  let detailsOpen = $state(false);
  let closed = false;

  const problemCount = $derived(
    report
      ? summarizeIssues(report).reduce((sum, { count }) => sum + count, 0)
      : 0,
  );

  async function refreshDetails() {
    report = await worker.getIndexReport();
    storageRefresh += 1;
  }

  async function openIndex() {
    const outcome = await worker.openIndex(archiveId);
    if (closed) return;
    if (outcome.kind === 'opened') {
      await refreshDetails();
      indexOpened = true;
    } else {
      indexState = { kind: outcome.kind };
    }
  }

  async function runIndex() {
    if (indexState.kind === 'running') return;
    indexState = { kind: 'running' };
    progress = undefined;
    if (storageMode === 'opfs-sahpool') {
      void requestPersistenceOnce(navigator.storage);
    }
    const onProgress = throttle((next: IndexProgress) => {
      progress = next;
    }, PROGRESS_INTERVAL_MS);
    try {
      const outcome = await worker.startIndex(
        { indexInMemoryConfirmed },
        Comlink.proxy(onProgress),
      );
      if (closed) return;
      if (outcome.kind === 'finished') {
        indexState = {
          kind:
            outcome.summary.status === 'cancelled' ? 'cancelled' : 'complete',
        };
        await refreshDetails();
      } else if (outcome.kind === 'write-failed') {
        indexState = { kind: 'write-failed', reason: outcome.reason };
        await refreshDetails();
      } else {
        indexState = { kind: 'idle' };
      }
    } finally {
      onProgress.cancel();
    }
  }

  async function guarded(action: () => Promise<void>) {
    try {
      await action();
    } catch (error) {
      if (!closed)
        indexState = { kind: 'failed', reason: describeError(error) };
    }
  }

  onMount(() => {
    void guarded(openIndex);
    return () => {
      closed = true;
    };
  });

  // Indexing waits for the user's answer to the memory warning.
  $effect(() => {
    if (indexOpened && !showMemoryWarning) {
      untrack(() => void guarded(runIndex));
    }
  });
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
    <StatusBar {storageMode} scanSummary={describeScan(scan.counts)}>
      {#snippet index()}
        <IndexStatus
          state={indexState}
          {progress}
          {problemCount}
          hasReport={report !== undefined}
          oncancel={() => void worker.cancelIndex()}
          onresume={() => void guarded(runIndex)}
          onshowdetails={() => (detailsOpen = true)}
        />
      {/snippet}
      {#snippet storageUsage()}
        <StorageUsage storage={navigator.storage} refresh={storageRefresh} />
      {/snippet}
    </StatusBar>
    {#if report}
      <IndexDetailsDialog bind:open={detailsOpen} {report} />
    {/if}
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
