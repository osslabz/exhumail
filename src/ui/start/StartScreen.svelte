<script module lang="ts">
  import type { ScanCounts } from '../../core/archive/model';

  export interface NoArchiveResult {
    rootName: string;
    counts: ScanCounts;
  }
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import { describeError } from '../../core/errors';
  import type { FolderSource } from '../../worker/api';
  import type { ArchiveRecord } from '../archives/archiveStore';
  import { describeScan } from '../archive/describeScan';
  import {
    pickDirectory,
    supportsDirectoryPicker,
  } from '../folderAccess/directoryPicker';
  import {
    entriesFromDrop,
    readDroppedFolder,
  } from '../folderAccess/droppedFolder';
  import { pickedFolderFromFiles } from '../folderAccess/pickedFolder';
  import RemoveArchiveDialog from './RemoveArchiveDialog.svelte';
  import { focusAfterRemoval } from './removalFocus';
  import { describeStartNotice, type StartNotice } from './startNotice';

  interface Props {
    remembered: readonly ArchiveRecord[];
    notice?: StartNotice;
    noArchive?: NoArchiveResult;
    scanningName?: string;
    storageMode: 'opfs-sahpool' | 'memory';
    onopen: (source: FolderSource) => void;
    onopenindexed: (record: ArchiveRecord) => void;
    onnotice: (notice: StartNotice) => void;
    onremove: (record: ArchiveRecord) => Promise<void>;
  }

  const {
    remembered,
    notice,
    noArchive,
    scanningName,
    storageMode,
    onopen,
    onopenindexed,
    onnotice,
    onremove,
  }: Props = $props();

  const NO_FOLDER_NAME = 'the selected folder';

  let input: HTMLInputElement;
  let openButton: HTMLButtonElement;
  let list: HTMLUListElement | undefined = $state();
  let asking = $state<ArchiveRecord>();
  let removing = false;

  // Reading a folder can fail on a revoked permission or a vanished entry.
  async function reading(rootName: string, read: () => Promise<void>) {
    try {
      await read();
    } catch (error) {
      onnotice({ kind: 'unreadable', rootName, reason: describeError(error) });
    }
  }

  function choose() {
    if (!supportsDirectoryPicker()) {
      input.click();
      return;
    }
    void reading(NO_FOLDER_NAME, async () => {
      const handle = await pickDirectory(
        window.showDirectoryPicker!.bind(window),
      );
      if (handle) onopen({ kind: 'handle', handle });
    });
  }

  // Only a persistent index outlives the session that built it.
  const indexOnly = (record: ArchiveRecord) =>
    !record.handle && storageMode === 'opfs-sahpool';

  function reopen(record: ArchiveRecord) {
    const { handle } = record;
    if (indexOnly(record)) {
      onopenindexed(record);
      return;
    }
    if (!handle) {
      choose();
      return;
    }
    void reading(record.rootName, async () => {
      const permission =
        (await handle.requestPermission?.({ mode: 'read' })) ?? 'granted';
      if (permission === 'granted') onopen({ kind: 'handle', handle });
      else onnotice({ kind: 'no-permission', rootName: record.rootName });
    });
  }

  const rowButton = (kind: 'reopen' | 'remove', id: string) =>
    list?.querySelector<HTMLButtonElement>(
      `[data-${kind}="${CSS.escape(id)}"]`,
    );

  async function answerRemoval(accepted: boolean) {
    const record = asking;
    asking = undefined;
    if (!record) return;
    if (!accepted) {
      rowButton('remove', record.id)?.focus();
      return;
    }
    // A second confirm while one removal runs would unlink the same files twice.
    if (removing) return;
    removing = true;
    const idsBefore = remembered.map(({ id }) => id);
    try {
      await onremove(record);
      await tick();
    } finally {
      removing = false;
    }
    if (remembered.some(({ id }) => id === record.id)) {
      rowButton('remove', record.id)?.focus();
      return;
    }
    const next = focusAfterRemoval(idsBefore, record.id);
    (next === undefined ? openButton : rowButton('reopen', next))?.focus();
  }

  function chosen() {
    const folder = pickedFolderFromFiles(input.files ?? []);
    // Clearing lets the user pick the same folder again.
    input.value = '';
    onopen({
      kind: 'files',
      ...(folder ?? { rootName: NO_FOLDER_NAME, files: [] }),
    });
  }

  // A drop while a picker is pending is harmless: open() ignores calls while scanning.
  function dropped(event: DragEvent) {
    event.preventDefault();
    if (scanningName !== undefined || !event.dataTransfer) return;
    const entries = entriesFromDrop(event.dataTransfer.items);
    void reading(NO_FOLDER_NAME, async () => {
      const folder = await readDroppedFolder(entries);
      if (folder) onopen({ kind: 'files', ...folder });
      else onnotice({ kind: 'not-a-single-folder' });
    });
  }
</script>

<main>
  <h1>Exhumail</h1>

  {#if notice}
    <p data-testid="start-notice" class="notice" role="status">
      {describeStartNotice(notice)}
    </p>
  {/if}

  {#if noArchive}
    <p data-testid="no-archive" role="status">
      No mail archive found in {noArchive.rootName.normalize('NFC')}.
    </p>
    <p data-testid="scan-summary">{describeScan(noArchive.counts)}</p>
  {/if}

  {#if scanningName !== undefined}
    <p data-testid="scanning" role="status">
      Scanning {scanningName.normalize('NFC')}…
    </p>
  {/if}

  <button
    type="button"
    data-testid="open-folder"
    bind:this={openButton}
    disabled={scanningName !== undefined}
    onclick={choose}
  >
    Open folder
  </button>
  <input
    type="file"
    webkitdirectory
    data-testid="folder-input"
    tabindex="-1"
    aria-hidden="true"
    class="visually-hidden"
    disabled={scanningName !== undefined}
    bind:this={input}
    onchange={chosen}
  />

  {#if remembered.length > 0}
    <h2>Remembered archives</h2>
    <ul data-testid="remembered-archives" bind:this={list}>
      {#each remembered as record (record.id)}
        <li data-testid="remembered-archive">
          <button
            type="button"
            data-reopen={record.id}
            disabled={scanningName !== undefined}
            onclick={() => reopen(record)}
          >
            Reopen {record.rootName.normalize('NFC')}
          </button>
          {#if indexOnly(record)}
            <span>
              Lists messages from the index. Open the folder again to read them.
            </span>
          {:else if !record.handle}
            <span>Choose the folder again.</span>
          {/if}
          <button
            type="button"
            data-testid="remove-archive"
            data-remove={record.id}
            disabled={scanningName !== undefined}
            onclick={() => (asking = record)}
          >
            Remove<span class="visually-hidden">
              {record.rootName.normalize('NFC')}
            </span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}

  <div
    role="presentation"
    class="drop-zone"
    data-testid="drop-zone"
    ondragover={(event) => event.preventDefault()}
    ondrop={dropped}
  >
    Or drop a folder here.
  </div>
</main>

<RemoveArchiveDialog
  name={asking?.rootName ?? ''}
  {storageMode}
  open={asking !== undefined}
  onanswer={answerRemoval}
/>

<style>
  main {
    max-width: 40rem;
    margin: 0 auto;
    padding: 2rem 1rem;
  }

  .notice {
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: 0.25rem;
  }

  .drop-zone {
    margin-top: 1.5rem;
    padding: 2rem;
    border: 2px dashed var(--muted);
    border-radius: 0.5rem;
    text-align: center;
  }
</style>
