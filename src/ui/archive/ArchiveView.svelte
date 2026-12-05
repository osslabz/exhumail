<script lang="ts">
  import type * as Comlink from 'comlink';
  import { onMount, tick, untrack } from 'svelte';
  import logoUrl from '../../../public/icon.svg';
  import type { ScanResult } from '../../core/archive/model';
  import type {
    AppWorkerApi,
    FolderSource,
    StorageMode,
  } from '../../worker/api';
  import type { ArchiveRecord } from '../rememberedArchives/archiveStore';
  import { describeScan } from './describeScan';
  import {
    describeFolderUnavailable,
    listsFromIndex,
    type FolderUnavailable,
  } from './folderUnavailable';
  import IndexDetailsDialog from './IndexDetailsDialog.svelte';
  import IndexStatus from './IndexStatus.svelte';
  import StorageUsage from './StorageUsage.svelte';
  import { formatBytes } from './formatBytes';
  import FolderTree from './FolderTree.svelte';
  import type { SearchSort } from '../../core/query/compileQuery';
  import MessageList from '../list/MessageList.svelte';
  import {
    ArchiveViewModel,
    type SelectFolderOptions,
  } from './archiveViewModel';
  import ShortcutsDialog from '../keyboard/ShortcutsDialog.svelte';
  import { commandFor, type Command } from '../keyboard/shortcuts';
  import { currentFocusArea } from '../keyboard/focusArea';
  import FolderPicker from '../folderAccess/FolderPicker.svelte';
  import ReaderPane from '../reader/ReaderPane.svelte';
  import { reactiveState } from '../reactiveState';
  import SearchBar from '../search/SearchBar.svelte';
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
  import { tooltip } from '../tooltip/tooltip';

  interface Props {
    worker: Comlink.Remote<AppWorkerApi>;
    archiveId: string;
    /** Absent while the archive's folder isn't open: the view then reads the index alone. */
    scan?: ScanResult;
    record?: ArchiveRecord;
    /** How the open folder was picked; absent while the folder isn't open. */
    sourceKind?: FolderSource['kind'];
    /** Why the archive's folder could not be read; the view then lists the index alone. */
    folderUnavailable?: FolderUnavailable;
    storageMode: StorageMode;
    /** Asks to close; `onLeave` runs once the close is taken. */
    onClose: (onLeave: () => void) => void;
    onPickFolder: (source: FolderSource) => void;
  }

  const {
    worker,
    archiveId,
    scan,
    record,
    sourceKind,
    folderUnavailable,
    storageMode,
    onClose,
    onPickFolder,
  }: Props = $props();

  const preferenceStore = browserPreferenceStore();
  let layout = $state<PaneLayout>(
    readPreference(preferenceStore, LAYOUT_KEY, parseLayout) ?? DEFAULT_LAYOUT,
  );

  function previewLayout(next: PaneLayout) {
    layout = next;
  }

  function changeLayout(next: PaneLayout) {
    previewLayout(next);
    writePreference(preferenceStore, LAYOUT_KEY, next);
  }

  let messageList = $state<{
    focus(): void;
    move(direction: 'next-message' | 'previous-message'): Promise<void>;
    resetScroll(): void;
  }>();
  let searchBar = $state<{ focus(): void; focusAndSelect(): void }>();
  let readerPane = $state<HTMLElement>();

  // The view is made for one archive, so the initial props are the ones to use.
  const model = untrack(
    () =>
      new ArchiveViewModel(worker, {
        archiveId,
        scan,
        record,
        sourceKind,
        storageMode,
        storage: navigator.storage,
        scrollListToTop: () => messageList?.resetScroll(),
      }),
  );
  const archive = reactiveState(model);
  const query = $derived(archive.current.query);
  const folderPath = $derived(archive.current.folderPath);
  const includeDeleted = $derived(archive.current.includeDeleted);
  const sort = $derived(archive.current.sort);
  const ranked = $derived(archive.current.ranked);
  const folderCounts = $derived(archive.current.folderCounts);
  // Named apart from the `list` snippet, which would shadow it in the markup.
  const listState = $derived(archive.current.list);
  const resultCount = $derived(archive.current.resultCount);
  const warnings = $derived(archive.current.warnings);
  const selectedId = $derived(archive.current.selectedId);
  // Named apart from the `reader` snippet, which would shadow it in the markup.
  const readerState = reactiveState(model.reader);
  const rootName = $derived(archive.current.rootName);
  const indexOnly = $derived(archive.current.indexOnly);
  const reindexNeedsFolder = $derived(archive.current.reindexNeedsFolder);
  const tree = $derived(archive.current.tree);
  const searchFolders = $derived(archive.current.searchFolders);
  const scopeName = $derived(archive.current.scopeName);
  const indexState = $derived(archive.current.index.state);
  const indexShown = $derived(listsFromIndex(indexState));
  const progress = $derived(archive.current.index.progress);
  const report = $derived(archive.current.index.report);
  const reportError = $derived(archive.current.index.reportError);
  const problemCount = $derived(archive.current.problemCount);
  const indexUnfinished = $derived(archive.current.indexUnfinished);
  const showMemoryWarning = $derived(archive.current.showMemoryWarning);
  const emptyList = $derived(archive.current.emptyList);

  let detailsOpen = $state(false);
  let shortcutsOpen = $state(false);

  // Stopped before the worker closes the archive, so no late read reaches it; an ignored close keeps the view working.
  function close() {
    onClose(() => model.dispose());
  }

  onMount(() => {
    void model.open();
    return () => model.dispose();
  });

  /** Makes the selected message visible: reveals a collapsed reading pane and stores that. */
  async function openMessage() {
    if (!layout.readerCollapsed) return;
    changeLayout(toggleCollapsed(layout, 'reader'));
    // Shows the pane before anyone focuses it.
    await tick();
  }

  /** The open-message command: openMessage(), then focus on the reader. */
  async function readSelectedMessage() {
    await openMessage();
    readerPane?.focus();
  }

  const commands: Record<Command, () => void> = {
    'focus-search': () => searchBar?.focusAndSelect(),
    'next-message': () => void messageList?.move('next-message'),
    'previous-message': () => void messageList?.move('previous-message'),
    'open-message': () => void readSelectedMessage(),
    'back-to-list': () => messageList?.focus(),
    'show-shortcuts': () => (shortcutsOpen = true),
  };

  function keydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing) return;
    const command = commandFor(event, currentFocusArea(document));
    if (!command) return;
    event.preventDefault();
    commands[command]();
  }

  function searchAllFolders() {
    model.selectFolder('');
    searchBar?.focus();
  }
</script>

<svelte:document onkeydown={keydown} />

<ArchiveLayout
  {layout}
  onLayout={changeLayout}
  onLayoutPreview={previewLayout}
  onFocusList={() => messageList?.focus()}
  bind:readerPane
>
  {#snippet topBar()}
    <div class="top-bar">
      <img class="app-logo" data-testid="app-logo" src={logoUrl} alt="" />
      <span class="app-name" data-testid="app-name">Exhumail</span>
      <h1 data-testid="archive-name">{rootName.normalize('NFC')}</h1>
      <SearchBar
        bind:this={searchBar}
        {query}
        onQuery={(text: string) => model.setQuery(text)}
        {scopeName}
        onClearScope={() => model.selectFolder('')}
        {warnings}
        folders={searchFolders}
        folderPath={folderPath === '' ? null : folderPath}
        onFolder={(path: string | null) => model.selectFolder(path ?? '')}
        onFocusList={() => messageList?.focus()}
        {resultCount}
      />
      <button
        type="button"
        class="icon"
        data-testid="toggle-folders"
        aria-label="Folder pane"
        use:tooltip
        aria-pressed={!layout.foldersCollapsed}
        onclick={() => changeLayout(toggleCollapsed(layout, 'folders'))}
      >
        <svg class="line-icon" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
          <path d="M6 2.5v11" />
        </svg>
      </button>
      <button
        type="button"
        class="icon"
        data-testid="toggle-reader"
        aria-label="Reading pane"
        use:tooltip
        aria-pressed={!layout.readerCollapsed}
        onclick={() => changeLayout(toggleCollapsed(layout, 'reader'))}
      >
        <svg class="line-icon" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
          <path d="M10 2.5v11" />
        </svg>
      </button>
      <button
        type="button"
        class="icon"
        data-testid="open-shortcuts"
        aria-label="Keyboard shortcuts"
        aria-keyshortcuts="?"
        use:tooltip
        onclick={() => (shortcutsOpen = true)}
      >
        <svg class="line-icon" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="6.5" />
          <path d="M6.2 6.3a1.9 1.9 0 1 1 2.6 1.8c-.5.3-.8.6-.8 1.2" />
          <path d="M8 11.4v.1" />
        </svg>
      </button>
      <ShortcutsDialog bind:open={shortcutsOpen} />
      <button
        type="button"
        class="icon"
        data-testid="close-archive"
        aria-label="Close archive"
        use:tooltip
        onclick={close}
      >
        <svg class="line-icon" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      </button>
    </div>
  {/snippet}
  {#snippet banner()}
    {#if indexOnly && indexState.kind === 'missing'}
      <p class="banner" data-testid="index-missing">
        The index for this archive is gone. Open the folder to index it again.
        <FolderPicker
          testId="open-folder-again"
          label="Open folder"
          onPick={onPickFolder}
        />
      </p>
    {:else if folderUnavailable}
      <p class="banner" data-testid="folder-unavailable" role="status">
        {describeFolderUnavailable(rootName, folderUnavailable, indexShown)}
        <FolderPicker
          testId="open-folder-again"
          label="Open folder again"
          onPick={onPickFolder}
        />
      </p>
    {:else if indexUnfinished}
      <p class="banner" data-testid="index-incomplete">
        Indexing was not finished. Open the folder again to finish indexing.
        <FolderPicker
          testId="open-folder-again"
          label="Open folder again"
          onPick={onPickFolder}
        />
      </p>
    {/if}
    {#if indexOnly && reportError}
      <p class="banner" data-testid="index-report-error" role="alert">
        The folders could not be listed: {reportError}
      </p>
    {/if}
    {#if showMemoryWarning && scan}
      <p class="memory-warning" data-testid="memory-warning" role="alert">
        This archive has {formatBytes(scan.counts.mailboxBytes)} of mailboxes. This
        browser keeps the index in memory, and an archive this large may not fit.
        <button type="button" onclick={() => model.confirmMemory()}>
          Index in memory anyway
        </button>
      </p>
    {/if}
  {/snippet}
  {#snippet folders()}
    <FolderTree
      root={tree}
      {archiveId}
      selectedPath={folderPath}
      counts={folderCounts}
      onSelect={(path: string, options?: SelectFolderOptions) =>
        model.selectFolder(path, options)}
    />
  {/snippet}
  {#snippet list()}
    <MessageList
      bind:this={messageList}
      list={listState}
      controls={model}
      {selectedId}
      {sort}
      {ranked}
      onSort={(choice: SearchSort) => model.setSort(choice)}
      {includeDeleted}
      onIncludeDeleted={(value: boolean) => model.setIncludeDeleted(value)}
      empty={emptyList}
      onSearchAllFolders={searchAllFolders}
      onOpen={() => void openMessage()}
    />
  {/snippet}
  {#snippet reader()}
    <ReaderPane
      reader={readerState.current}
      controls={model.reader}
      {query}
      {reindexNeedsFolder}
      onReindex={() => model.startIndexing()}
      {onPickFolder}
      onSelectFolder={(path: string) => model.selectFolder(path)}
    />
  {/snippet}
  {#snippet statusBar()}
    <StatusBar {storageMode} scanSummary={scan && describeScan(scan.counts)}>
      {#snippet index()}
        <IndexStatus
          state={indexState}
          {progress}
          {problemCount}
          hasDetails={report !== undefined || reportError !== undefined}
          onCancel={() => model.cancelIndexing()}
          onResume={() => model.startIndexing()}
          onRetry={() => model.startIndexing()}
          onShowDetails={() => (detailsOpen = true)}
        />
      {/snippet}
      {#snippet storageUsage()}
        <StorageUsage storage={navigator.storage} refresh={report} />
      {/snippet}
    </StatusBar>
    {#if report || reportError}
      <IndexDetailsDialog bind:open={detailsOpen} {report} {reportError} />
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

  .app-logo {
    display: block;
    width: 1.5rem;
    height: 1.5rem;
  }

  .app-name {
    font-size: var(--text-md);
    font-weight: 600;
  }

  h1 {
    margin: 0;
    font-size: var(--text-md);
  }

  .banner,
  .memory-warning {
    margin: 0;
    padding: 0.5rem 1rem;
    border-bottom: 1px solid var(--border);
  }
</style>
