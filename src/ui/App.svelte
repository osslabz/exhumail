<script lang="ts">
  import { onMount } from 'svelte';
  import { registerSW } from 'virtual:pwa-register';
  import type { FolderSource } from '../worker/api';
  import FolderMismatchDialog from './folderAccess/FolderMismatchDialog.svelte';
  import ArchiveView from './archive/ArchiveView.svelte';
  import { AppSession } from './appSession';
  import type { ArchiveRecord } from './rememberedArchives/archiveStore';
  import {
    readArchiveParam,
    withArchiveParam,
  } from './rememberedArchives/archiveUrl';
  import { blockStrayDrop } from './folderAccess/strayDrop';
  import { reactiveState } from './reactiveState';
  import StartLayout from './start/StartLayout.svelte';
  import StartScreen from './start/StartScreen.svelte';
  import type { StartNotice } from './start/startNotice';
  import { describeStorageMode } from './storage/storageModeText';
  import UpdateNotice from './pwa/UpdateNotice.svelte';
  import { watchForUpdates, type PendingUpdate } from './pwa/updates';
  import { createWorkerClient } from './workerClient';

  const session = new AppSession(createWorkerClient, {
    readArchiveParam: () => readArchiveParam(new URL(location.href)),
    showArchiveParam: (archiveId) =>
      history.replaceState(
        null,
        '',
        withArchiveParam(new URL(location.href), archiveId),
      ),
  });
  const app = reactiveState(session);
  const view = $derived(app.current.view);
  const storage = $derived(app.current.storage);
  const remembered = $derived(app.current.remembered);
  const folderMismatch = $derived(app.current.folderMismatch);
  const worker = $derived(app.current.worker);
  let pendingUpdate = $state<PendingUpdate>();

  onMount(() => {
    watchForUpdates(registerSW, (update) => (pendingUpdate = update));
    void session.start();
  });
</script>

<!-- A changed fragment names another archive, and startup is what opens it. -->
<svelte:window
  onhashchange={() => location.reload()}
  ondragover={blockStrayDrop}
  ondrop={blockStrayDrop}
/>

{#snippet retryButton(testId: string)}
  <button
    type="button"
    class="primary"
    data-testid={testId}
    onclick={() => void session.retry()}
  >
    Try again
  </button>
{/snippet}

<div class="page">
  <UpdateNotice update={pendingUpdate} />
  {#if view.kind === 'starting' || view.kind === 'locked' || view.kind === 'startup-error'}
    <StartLayout>
      {#if view.kind === 'starting'}
        <p data-testid="starting" role="status">Starting…</p>
      {:else if view.kind === 'locked'}
        <div role="alert">
          <p data-testid="storage-locked">
            Exhumail is already open in another tab.
          </p>
          <p>Close that tab, then try again.</p>
        </div>
        {@render retryButton('retry-locked')}
      {:else}
        <p data-testid="startup-error" role="alert">
          {view.hadStarted
            ? 'Exhumail stopped working'
            : 'Exhumail could not start'}: {view.reason}
        </p>
        {@render retryButton('retry-start')}
      {/if}
    </StartLayout>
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
            sourceKind={view.sourceKind}
            folderUnavailable={view.folderUnavailable}
            storageMode={storage.mode}
            onClose={(onLeave: () => void) => session.close(onLeave)}
            onPickFolder={(source: FolderSource) =>
              session.reopen(source, archiveId)}
          />
        {/key}
      {:else}
        <StartScreen
          {remembered}
          notice={view.kind === 'start' ? view.notice : undefined}
          noArchive={view.kind === 'start' ? view.noArchive : undefined}
          closedArchiveId={view.kind === 'start'
            ? view.closedArchiveId
            : undefined}
          scanningName={view.kind === 'scanning' ? view.rootName : undefined}
          storageMode={storage.mode}
          onOpen={(source: FolderSource) => session.open(source)}
          onOpenIndexed={(record: ArchiveRecord) => session.openIndexed(record)}
          onReopen={(
            record: ArchiveRecord,
            handle: FileSystemDirectoryHandle,
          ) => session.reopenRemembered(record, handle)}
          onNotice={(notice: StartNotice) => session.showNotice(notice)}
          onRemove={(record: ArchiveRecord) => session.remove(record)}
        />
        <footer>
          <span data-testid="storage-mode" data-mode={storage.mode}>
            {describeStorageMode(storage.mode)}
          </span>
        </footer>
      {/if}
      <FolderMismatchDialog
        mismatch={folderMismatch}
        onAnswer={(accepted: boolean) => session.answerFolderMismatch(accepted)}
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
    font-size: var(--text-xs);
    border-top: 1px solid var(--border);
  }
</style>
