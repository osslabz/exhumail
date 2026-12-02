<script module lang="ts">
  import type { ScanCounts } from '../../core/archive/model';

  export interface NoArchiveResult {
    rootName: string;
    counts: ScanCounts;
  }
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import logoUrl from '../../../public/icon.svg';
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
  // The single-file build has no service worker, so it cannot start offline.
  const OFFLINE_CAPABLE = import.meta.env.MODE !== 'single';

  let input: HTMLInputElement;
  let openButton: HTMLButtonElement;
  let list: HTMLUListElement | undefined = $state();
  let asking = $state<ArchiveRecord>();
  let removing = false;
  let dragging = $state(false);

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

  // Moving over the card's children also fires dragleave on the card.
  function leftDropZone(event: DragEvent) {
    const card = event.currentTarget as HTMLElement;
    if (!card.contains(event.relatedTarget as Node | null)) dragging = false;
  }

  // A drop while a picker is pending is harmless: open() ignores calls while scanning.
  function dropped(event: DragEvent) {
    event.preventDefault();
    dragging = false;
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
  <header>
    <img
      class="logo"
      data-testid="start-logo"
      src={logoUrl}
      alt=""
      width="96"
      height="96"
    />
    <h1>Exhumail</h1>
    <p class="tagline" data-testid="start-tagline">
      Read and search your old mail archives, right in your browser.
    </p>
  </header>

  <ul class="points" data-testid="start-points">
    <li>
      Thunderbird, Postbox and other mbox files, and The Bat! message bases.
    </li>
    <li>
      Indexed in this browser. Nothing is uploaded, and your files are only
      read.
    </li>
    <li>
      {storageMode === 'opfs-sahpool'
        ? 'The index stays, so reopening is instant.'
        : 'The index is kept only while this page is open.'}
    </li>
  </ul>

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

  <div
    role="presentation"
    class="drop-zone"
    data-testid="drop-zone"
    data-dragging={dragging}
    ondragenter={() => (dragging = true)}
    ondragover={(event) => event.preventDefault()}
    ondragleave={leftDropZone}
    ondrop={dropped}
  >
    <button
      type="button"
      class="open-folder"
      data-testid="open-folder"
      bind:this={openButton}
      disabled={scanningName !== undefined}
      onclick={choose}
    >
      Open folder
    </button>
    <p class="drop-hint">or drop a folder here</p>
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
  </div>

  {#if remembered.length > 0}
    <section>
      <h2>Remembered archives</h2>
      <ul class="archives" data-testid="remembered-archives" bind:this={list}>
        {#each remembered as record (record.id)}
          <li data-testid="remembered-archive">
            <button
              type="button"
              class="reopen"
              data-reopen={record.id}
              disabled={scanningName !== undefined}
              onclick={() => reopen(record)}
            >
              Reopen {record.rootName.normalize('NFC')}
            </button>
            {#if indexOnly(record)}
              <span class="hint">
                Lists messages from the index. Open the folder again to read
                them.
              </span>
            {:else if !record.handle}
              <span class="hint">Choose the folder again.</span>
            {/if}
            <button
              type="button"
              class="remove"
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
    </section>
  {/if}

  <footer data-testid="start-footer">
    {#if OFFLINE_CAPABLE}
      <span>Works offline</span>
      <span aria-hidden="true">·</span>
    {/if}
    <a
      href="https://github.com/osslabz/exhumail"
      target="_blank"
      rel="noopener noreferrer"
    >
      Source on GitHub
    </a>
  </footer>
</main>

<RemoveArchiveDialog
  name={asking?.rootName ?? ''}
  {storageMode}
  open={asking !== undefined}
  onanswer={answerRemoval}
/>

<style>
  main {
    max-width: 42rem;
    margin: 0 auto;
    padding: 2rem 1rem;
  }

  header {
    text-align: center;
  }

  .logo {
    display: block;
    margin: 0 auto 0.5rem;
    max-width: 100%;
    height: auto;
  }

  h1 {
    margin: 0;
  }

  .tagline {
    margin: 0.5rem 0 0;
    font-size: 1.125rem;
    color: var(--muted);
  }

  .points {
    margin: 1.5rem 0;
    padding-left: 1.5rem;
  }

  .points li + li {
    margin-top: 0.5rem;
  }

  .notice {
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: 0.25rem;
  }

  .drop-zone {
    padding: 2rem 1rem;
    border: 2px dashed var(--muted);
    border-radius: 0.5rem;
    background: var(--pane);
    text-align: center;
  }

  .drop-zone[data-dragging='true'] {
    border-style: solid;
    border-color: var(--accent);
    background: var(--selected);
  }

  .open-folder {
    padding: 0.625rem 1.5rem;
    border: 1px solid var(--accent);
    border-radius: 0.375rem;
    background: var(--accent);
    color: var(--bg);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }

  .drop-hint {
    margin: 0.75rem 0 0;
    color: var(--muted);
  }

  section {
    margin-top: 2rem;
  }

  h2 {
    margin: 0 0 0.5rem;
    font-size: 1.125rem;
  }

  .archives {
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--border);
    border-radius: 0.5rem;
  }

  .archives li {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    column-gap: 0.75rem;
    padding: 0.5rem 0.75rem;
  }

  .archives li + li {
    border-top: 1px solid var(--border);
  }

  .reopen {
    grid-column: 1;
    padding: 0.25rem 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    font-weight: 600;
    text-align: left;
    overflow-wrap: anywhere;
    cursor: pointer;
  }

  .hint {
    grid-column: 1;
    color: var(--muted);
    font-size: 0.875rem;
  }

  .remove {
    grid-column: 2;
    grid-row: 1 / span 2;
    padding: 0.25rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: 0.375rem;
    background: none;
    color: var(--fg);
    font: inherit;
    cursor: pointer;
  }

  button:disabled {
    opacity: 0.6;
    cursor: default;
  }

  footer {
    margin-top: 2rem;
    text-align: center;
    color: var(--muted);
    font-size: 0.875rem;
  }

  footer a {
    color: var(--accent);
  }
</style>
