<script lang="ts">
  import { onMount } from 'svelte';
  import type { ScanResult } from '../core/archive/model';
  import { describeError } from '../core/errors';
  import type { FolderSource } from '../worker/api';
  import type { StorageStatus } from '../worker/storagePool';
  import FolderMismatchDialog from './folderAccess/FolderMismatchDialog.svelte';
  import ArchiveView from './archive/ArchiveView.svelte';
  import { listArchives, type ArchiveRecord } from './archives/archiveStore';
  import { removeArchive } from './archives/removeArchive';
  import { readArchiveParam, withArchiveParam } from './archives/archiveUrl';
  import {
    openFolder,
    reopenFolder,
    rootNameOf,
    type OpenOutcome,
  } from './archives/openFolder';
  import { chooseStartup } from './archives/startup';
  import StartScreen, {
    type NoArchiveResult,
  } from './start/StartScreen.svelte';
  import type { StartNotice } from './start/startNotice';
  import UpdateNotice from './pwa/UpdateNotice.svelte';
  import type { PendingUpdate } from './pwa/updates';
  import { createWorkerClient } from './workerClient';

  type View =
    | { kind: 'starting' }
    | { kind: 'locked' }
    | { kind: 'startup-error'; reason: string }
    | { kind: 'start'; notice?: StartNotice; noArchive?: NoArchiveResult }
    | { kind: 'scanning'; rootName: string }
    | {
        kind: 'archive';
        /** Remounts the archive view when the same archive is opened again. */
        openCount: number;
        archiveId: string;
        scan?: ScanResult;
        record?: ArchiveRecord;
        indexInMemoryConfirmed: boolean;
      };

  const worker = createWorkerClient();

  let view = $state.raw<View>({ kind: 'starting' });
  let storage = $state<Exclude<StorageStatus, { mode: 'locked' }>>();
  let remembered = $state<ArchiveRecord[]>([]);
  let openCount = 0;
  let folderMismatch = $state<{ answer(accepted: boolean): void }>();
  let pendingUpdate = $state<PendingUpdate>();

  export function showUpdate(update: PendingUpdate) {
    pendingUpdate = update;
  }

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

  async function remove(record: ArchiveRecord) {
    const startView = view;
    if (startView.kind !== 'start') return;
    const outcome = await removeArchive(worker, record.id);
    const { rootName } = record;
    const notice: StartNotice =
      outcome.kind === 'removed'
        ? { kind: 'removed', rootName }
        : { kind: 'remove-failed', rootName, reason: outcome.reason };
    remembered = await listArchivesOrEmpty();
    // A Reopen or Open folder during the removal owns the view now.
    if (view === startView) view = { kind: 'start', notice };
  }

  async function openIndexed(record: ArchiveRecord) {
    if (view.kind === 'scanning') return;
    try {
      await worker.closeArchive();
    } catch (error) {
      showNotice({ kind: 'close-failed', reason: describeError(error) });
      return;
    }
    showArchiveParam(record.id);
    view = {
      kind: 'archive',
      openCount: (openCount += 1),
      archiveId: record.id,
      record,
      indexInMemoryConfirmed: false,
    };
  }

  async function open(source: FolderSource) {
    if (view.kind === 'scanning') return;
    view = { kind: 'scanning', rootName: rootNameOf(source) };
    show(await openFolder(worker, source));
  }

  // The archive stays on screen while the user is asked, so declining changes nothing.
  async function reopen(source: FolderSource, archiveId: string) {
    if (view.kind !== 'archive' || folderMismatch) return;
    const outcome = await reopenFolder(
      worker,
      source,
      archiveId,
      askToUseFolder,
      () => (view = { kind: 'scanning', rootName: rootNameOf(source) }),
    );
    if (outcome.kind !== 'declined') show(outcome);
  }

  function askToUseFolder(): Promise<boolean> {
    return new Promise((resolve) => (folderMismatch = { answer: resolve }));
  }

  function answerFolderMismatch(accepted: boolean) {
    folderMismatch?.answer(accepted);
    folderMismatch = undefined;
  }

  function show(outcome: OpenOutcome) {
    switch (outcome.kind) {
      case 'opened':
        if (outcome.record) showArchiveParam(outcome.record.id);
        view = {
          kind: 'archive',
          openCount: (openCount += 1),
          archiveId: outcome.archiveId,
          scan: outcome.scan,
          record: outcome.record,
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

<div class="page">
  <UpdateNotice update={pendingUpdate} />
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
  {:else if storage}
    <div class="shell">
      {#if view.kind === 'archive' && storage}
        {#key view.openCount}
          {@const archiveId = view.archiveId}
          <ArchiveView
            {worker}
            archiveId={view.archiveId}
            scan={view.scan}
            record={view.record}
            storageMode={storage.mode}
            indexInMemoryConfirmed={view.indexInMemoryConfirmed}
            onconfirmmemory={() => {
              if (view.kind === 'archive')
                view = { ...view, indexInMemoryConfirmed: true };
            }}
            onclose={close}
            onpickfolder={(source: FolderSource) => reopen(source, archiveId)}
          />
        {/key}
      {:else}
        <StartScreen
          {remembered}
          notice={view.kind === 'start' ? view.notice : undefined}
          noArchive={view.kind === 'start' ? view.noArchive : undefined}
          scanningName={view.kind === 'scanning' ? view.rootName : undefined}
          storageMode={storage.mode}
          onopen={open}
          onopenindexed={openIndexed}
          onnotice={showNotice}
          onremove={remove}
        />
        <footer>
          Storage: <span data-testid="storage-mode">{storage.mode}</span>
        </footer>
      {/if}
      <FolderMismatchDialog
        open={folderMismatch !== undefined}
        onanswer={answerFolderMismatch}
      />
    </div>
  {/if}
</div>

<style>
  .page {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    height: 100vh;
    height: 100dvh;
  }

  .shell {
    display: grid;
    grid-template-rows: 1fr auto;
    min-height: 0;
  }

  footer {
    padding: 0.25rem 1rem;
    font-size: 0.8rem;
    border-top: 1px solid var(--border);
  }
</style>
