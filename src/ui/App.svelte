<script lang="ts">
  import { onMount } from 'svelte';
  import type { ScanResult } from '../core/archive/model';
  import { describeError } from '../core/errors';
  import type { FolderSource } from '../worker/api';
  import type { StorageStatus } from '../worker/storagePool';
  import ArchiveView from './archive/ArchiveView.svelte';
  import { listArchives, type ArchiveRecord } from './archives/archiveStore';
  import { readArchiveParam, withArchiveParam } from './archives/archiveUrl';
  import { openFolder, rootNameOf } from './archives/openFolder';
  import { chooseStartup } from './archives/startup';
  import StartScreen, {
    type NoArchiveResult,
  } from './start/StartScreen.svelte';
  import type { StartNotice } from './start/startNotice';
  import { createWorkerClient } from './workerClient';

  type View =
    | { kind: 'starting' }
    | { kind: 'locked' }
    | { kind: 'startup-error'; reason: string }
    | { kind: 'start'; notice?: StartNotice; noArchive?: NoArchiveResult }
    | { kind: 'scanning'; rootName: string }
    | {
        kind: 'archive';
        archiveId: string;
        scan: ScanResult;
        indexInMemoryConfirmed: boolean;
      };

  const worker = createWorkerClient();

  let view = $state<View>({ kind: 'starting' });
  let storage = $state<Exclude<StorageStatus, { mode: 'locked' }>>();
  let remembered = $state<ArchiveRecord[]>([]);

  onMount(async () => {
    try {
      const status = await worker.initStorage();
      if (status.mode === 'locked') {
        view = { kind: 'locked' };
        return;
      }
      storage = status;
      remembered = await listArchivesOrEmpty();
      const choice = await chooseStartup(
        remembered,
        readArchiveParam(new URL(location.href)),
      );
      if (choice.kind === 'open') {
        await open({ kind: 'handle', handle: choice.handle });
      } else {
        view = { kind: 'start', notice: choice.notice };
      }
    } catch (error) {
      view = { kind: 'startup-error', reason: describeError(error) };
    }
  });

  // Remembered archives are a convenience: without IndexedDB the start screen still works.
  async function listArchivesOrEmpty(): Promise<ArchiveRecord[]> {
    try {
      return await listArchives();
    } catch {
      return [];
    }
  }

  function showNotice(notice: StartNotice) {
    view = { kind: 'start', notice };
  }

  function showArchiveParam(archiveId: string | null) {
    history.replaceState(
      null,
      '',
      withArchiveParam(new URL(location.href), archiveId),
    );
  }

  async function close() {
    let notice: StartNotice | undefined;
    try {
      await worker.closeArchive();
    } catch (error) {
      notice = { kind: 'close-failed', reason: describeError(error) };
    }
    showArchiveParam(null);
    remembered = await listArchivesOrEmpty();
    view = { kind: 'start', notice };
  }

  async function open(source: FolderSource) {
    if (view.kind === 'scanning') return;
    view = { kind: 'scanning', rootName: rootNameOf(source) };
    const outcome = await openFolder(worker, source);
    switch (outcome.kind) {
      case 'opened':
        if (outcome.record) showArchiveParam(outcome.record.id);
        view = {
          kind: 'archive',
          archiveId: outcome.archiveId,
          scan: outcome.scan,
          indexInMemoryConfirmed: false,
        };
        break;
      case 'no-archive':
        view = {
          kind: 'start',
          noArchive: {
            rootName: outcome.scan.rootName,
            counts: outcome.scan.counts,
          },
        };
        break;
      case 'unreadable':
        view = { kind: 'start', notice: { ...outcome } };
        break;
    }
  }
</script>

{#if view.kind === 'starting'}
  <p>Starting</p>
{:else if view.kind === 'locked'}
  <p data-testid="storage-locked" role="alert">
    Exhumail is already open in another tab.
  </p>
{:else if view.kind === 'startup-error'}
  <p data-testid="startup-error" role="alert">
    Exhumail could not start: {view.reason}
  </p>
{:else}
  <div class="shell">
    {#if view.kind === 'archive' && storage}
      <ArchiveView
        {worker}
        archiveId={view.archiveId}
        scan={view.scan}
        storageMode={storage.mode}
        indexInMemoryConfirmed={view.indexInMemoryConfirmed}
        onconfirmmemory={() => {
          if (view.kind === 'archive') view.indexInMemoryConfirmed = true;
        }}
        onclose={close}
        onpickfolder={open}
      />
    {:else}
      <StartScreen
        {remembered}
        notice={view.kind === 'start' ? view.notice : undefined}
        noArchive={view.kind === 'start' ? view.noArchive : undefined}
        scanningName={view.kind === 'scanning' ? view.rootName : undefined}
        onopen={open}
        onnotice={showNotice}
      />
      <footer>
        Storage: <span data-testid="storage-mode">{storage?.mode}</span>
      </footer>
    {/if}
  </div>
{/if}

<style>
  .shell {
    display: grid;
    grid-template-rows: 1fr auto;
    min-height: 100vh;
    min-height: 100dvh;
  }

  footer {
    padding: 0.25rem 1rem;
    font-size: 0.8rem;
    border-top: 1px solid var(--border);
  }
</style>
