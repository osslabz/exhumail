<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { describeError } from '../../core/errors';
  import type { FolderSource, StorageMode } from '../../worker/api';
  import type { ArchiveRecord } from '../rememberedArchives/archiveStore';
  import { describeScan } from '../archive/describeScan';
  import {
    entriesFromDrop,
    readDroppedFolder,
  } from '../folderAccess/droppedFolder';
  import { supportsDirectoryPicker } from '../folderAccess/directoryPicker';
  import FolderPicker from '../folderAccess/FolderPicker.svelte';
  import RemoveArchiveDialog from './RemoveArchiveDialog.svelte';
  import StartLayout from './StartLayout.svelte';
  import { focusAfterRemoval } from './removalFocus';
  import { lastOpenedLines } from './sameNamedArchives';
  import {
    describeStartNotice,
    type NoArchiveResult,
    type StartNotice,
  } from './startNotice';

  interface Props {
    remembered: readonly ArchiveRecord[];
    notice?: StartNotice;
    noArchive?: NoArchiveResult;
    scanningName?: string;
    /** The archive just closed, whose Reopen button takes focus. */
    closedArchiveId?: string;
    storageMode: StorageMode;
    onOpen: (source: FolderSource) => void;
    onOpenIndexed: (record: ArchiveRecord) => void;
    onReopen: (
      record: ArchiveRecord,
      handle: FileSystemDirectoryHandle,
    ) => void;
    onNotice: (notice: StartNotice) => void;
    onRemove: (record: ArchiveRecord) => Promise<void>;
  }

  const {
    remembered,
    notice,
    noArchive,
    scanningName,
    closedArchiveId,
    storageMode,
    onOpen,
    onOpenIndexed,
    onReopen,
    onNotice,
    onRemove,
  }: Props = $props();

  const NO_FOLDER_NAME = 'the selected folder';
  // The single-file build has no service worker, so it cannot start offline.
  const OFFLINE_CAPABLE = import.meta.env.MODE !== 'single';

  let picker: { choose(): void; focus(): void } | undefined;
  let list: HTMLUListElement | undefined = $state();
  let asking = $state<ArchiveRecord>();
  let removing = false;
  let dragging = $state(false);

  // Reading a folder can fail on a revoked permission or a vanished entry.
  async function reading(rootName: string, read: () => Promise<void>) {
    try {
      await read();
    } catch (error) {
      onNotice({ kind: 'unreadable', rootName, reason: describeError(error) });
    }
  }

  const lastOpenedById = $derived(lastOpenedLines(remembered));

  // Only a persistent index outlives the session that built it.
  const indexOnly = (record: ArchiveRecord) =>
    !record.handle && storageMode === 'opfs-sahpool';

  function reopen(record: ArchiveRecord) {
    const { handle } = record;
    if (indexOnly(record)) {
      onOpenIndexed(record);
      return;
    }
    if (!handle) {
      picker?.choose();
      return;
    }
    onReopen(record, handle);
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
      await onRemove(record);
      await tick();
    } finally {
      removing = false;
    }
    if (remembered.some(({ id }) => id === record.id)) {
      rowButton('remove', record.id)?.focus();
      return;
    }
    const next = focusAfterRemoval(idsBefore, record.id);
    (next === undefined ? picker : rowButton('reopen', next))?.focus();
  }

  // Focus on the removed Close button would fall back to the page.
  onMount(() => {
    if (closedArchiveId === undefined) return;
    (rowButton('reopen', closedArchiveId) ?? picker)?.focus();
  });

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
      if (folder) onOpen({ kind: 'files', ...folder });
      else onNotice({ kind: 'not-a-single-folder' });
    });
  }
</script>

<StartLayout>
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
    {#if !supportsDirectoryPicker()}
      <li>
        This browser forgets the folder between visits, so you pick it again to
        read your messages.
      </li>
    {/if}
  </ul>

  <!-- Always present, so a notice that appears is announced. -->
  <div role="status" aria-label="Notice">
    <!-- Each notice gets a new node, so the same text again is announced again. -->
    {#key notice}
      {#if notice}
        <p data-testid="start-notice" class="notice">
          {describeStartNotice(notice)}
        </p>
      {/if}
    {/key}
  </div>

  {#if noArchive}
    <div class="notice error" data-testid="no-archive-result" role="alert">
      <p data-testid="no-archive">
        No mail archive found in {noArchive.rootName.normalize('NFC')}.
      </p>
      <p data-testid="scan-summary">{describeScan(noArchive.counts)}</p>
      <p>
        Pick the folder that holds your mail. The hint "Which folder?" below
        says where it usually is.
      </p>
    </div>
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
    <FolderPicker
      bind:this={picker}
      label="Open folder"
      testId="open-folder"
      inputTestId="folder-input"
      class="primary open-folder"
      disabled={scanningName !== undefined}
      onPick={onOpen}
      onEmpty={() =>
        onOpen({ kind: 'files', rootName: NO_FOLDER_NAME, files: [] })}
      onFailure={(reason: string) =>
        onNotice({ kind: 'unreadable', rootName: NO_FOLDER_NAME, reason })}
    />
    <p class="drop-hint muted">or drop a folder here</p>
  </div>

  <details
    class="folder-help"
    data-testid="folder-help"
    open={noArchive !== undefined}
  >
    <summary>Which folder?</summary>
    <p>
      Pick the folder your mail program kept its mail in. Exhumail finds the
      mailboxes inside, so picking a folder above it also works.
    </p>
    <dl>
      <dt>Thunderbird</dt>
      <dd>
        Windows: AppData\Roaming\Thunderbird in your user folder. Mac:
        Library/Thunderbird in your home folder. Linux: .thunderbird in your
        home folder; for the Snap or Flatpak app, look under snap/thunderbird or
        .var/app in your home folder.
      </dd>
      <dt>Postbox</dt>
      <dd>
        Windows: AppData\Roaming\PostboxApp in your user folder, or
        AppData\Roaming\Postbox up to version 5. Mac: Library/Application
        Support/PostboxApp in your home folder, or …/Postbox up to version 5.
      </dd>
      <dt>The Bat!</dt>
      <dd>
        Windows: AppData\Roaming\The Bat! in your user folder, unless the mail
        folder was moved in The Bat!'s settings.
      </dd>
    </dl>
    <p>
      On Windows XP the user folder is under Documents and Settings, and
      AppData\Roaming is called Application Data.
    </p>
    <p>
      AppData, Library and .thunderbird are hidden. To see them in the folder
      dialog, press Cmd+Shift+period on a Mac or Ctrl+H on Linux. On Windows,
      type the path into the dialog's address bar.
    </p>
  </details>

  {#if remembered.length > 0}
    <section>
      <h2>Remembered archives</h2>
      <ul class="archives" data-testid="remembered-archives" bind:this={list}>
        {#each remembered as record (record.id)}
          {@const name = record.rootName.normalize('NFC')}
          {@const lastOpened = lastOpenedById.get(record.id)}
          <li data-testid="remembered-archive">
            <button
              type="button"
              class="link-button reopen"
              data-reopen={record.id}
              aria-label={lastOpened && `Reopen ${name}. ${lastOpened}`}
              disabled={scanningName !== undefined}
              onclick={() => reopen(record)}
            >
              Reopen {name}
            </button>
            {#if lastOpened}
              <!-- The row's button names carry the day, so readers skip this copy. -->
              <span class="hint muted" aria-hidden="true">{lastOpened}</span>
            {/if}
            {#if indexOnly(record)}
              <span class="hint muted">
                Lists messages from the index. Open the folder again to read
                them.
              </span>
            {:else if !record.handle}
              <span class="hint muted">Choose the folder again.</span>
            {/if}
            <button
              type="button"
              class="remove"
              data-testid="remove-archive"
              data-remove={record.id}
              aria-label={lastOpened && `Remove ${name}. ${lastOpened}`}
              disabled={scanningName !== undefined}
              onclick={() => (asking = record)}
            >
              Remove<span class="visually-hidden">
                {name}
              </span>
            </button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <footer class="muted" data-testid="start-footer">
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
</StartLayout>

<RemoveArchiveDialog
  name={asking?.rootName ?? ''}
  {storageMode}
  open={asking !== undefined}
  onAnswer={answerRemoval}
/>

<style>
  .points {
    margin: 1.5rem 0;
    padding-left: 1.5rem;
  }

  .points li + li {
    margin-top: 0.5rem;
  }

  .notice {
    margin: 1em 0;
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .notice.error {
    border-left: 0.25rem solid var(--danger);
  }

  .notice.error p {
    margin: 0.25rem 0;
  }

  .drop-zone {
    padding: 2rem 1rem;
    border: 2px dashed var(--muted);
    border-radius: var(--radius-lg);
    background: var(--pane);
    text-align: center;
  }

  .drop-zone[data-dragging='true'] {
    border-style: solid;
    border-color: var(--accent);
    background: var(--selected);
  }

  .drop-zone :global(.open-folder) {
    min-height: 2.5rem;
    padding: 0 1.5rem;
    font-size: var(--text-md);
  }

  .drop-hint {
    margin: 0.75rem 0 0;
  }

  .folder-help {
    margin-top: 1rem;
  }

  .folder-help summary {
    cursor: pointer;
    color: var(--accent);
  }

  .folder-help dt {
    font-weight: 600;
  }

  .folder-help dd {
    margin: 0 0 0.5rem 1rem;
    overflow-wrap: anywhere;
  }

  section {
    margin-top: 2rem;
  }

  h2 {
    margin: 0 0 0.5rem;
    font-size: var(--text-lg);
  }

  .archives {
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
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
    font-size: var(--text-md);
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .hint {
    grid-column: 1;
    font-size: var(--text-sm);
  }

  .remove {
    grid-column: 2;
    grid-row: 1 / span 3;
  }

  footer {
    margin-top: 2rem;
    text-align: center;
    font-size: var(--text-sm);
  }

  footer a {
    color: var(--accent);
  }
</style>
