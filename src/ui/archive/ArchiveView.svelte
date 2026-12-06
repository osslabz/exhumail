<script lang="ts">
  import type * as Comlink from 'comlink';
  import { onMount, tick, untrack } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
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
    INDEX_ONLY,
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
  import {
    commandFor,
    type Command,
    type FocusArea,
  } from '../keyboard/shortcuts';
  import { currentFocusArea, focusAreaOf } from '../keyboard/focusArea';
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
  import {
    backControl,
    NARROW_LAYOUT_QUERY,
    narrowPaneToShow,
    type ArchivePane,
  } from '../layout/narrowPane';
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
  let folderTree = $state<{ focus(): void }>();

  const narrowLayout = new MediaQuery(NARROW_LAYOUT_QUERY);
  /** The focus area of the last focus outside a dialog. */
  let focusBeforeDialog: FocusArea = 'other';
  /** The one pane on screen in the narrow layout, undefined in the wide one; entering narrow keeps focus on screen. */
  let narrowPane = $derived.by((): ArchivePane | undefined => {
    if (!narrowLayout.current) return undefined;
    // A cleared selection leaves the reader screen with nothing to read.
    const messageSelected = selectedId !== null;
    return untrack(() => paneToShow(messageSelected));
  });
  const back = $derived(
    narrowPane === undefined ? undefined : backControl(narrowPane),
  );

  async function showPane(pane: ArchivePane) {
    narrowPane = pane;
    // Shows the pane before anyone focuses it.
    await tick();
    focusPane(pane);
  }

  function focusPane(pane: ArchivePane) {
    if (pane === 'folders') folderTree?.focus();
    else if (pane === 'list') messageList?.focus();
    else readerPane?.focus();
  }

  // A dialog closing hands focus back to where it was before, so that pane must stay on screen.
  function paneToShow(messageSelected: boolean): ArchivePane {
    const area = currentFocusArea(document);
    return narrowPaneToShow(
      area === 'dialog' ? focusBeforeDialog : area,
      messageSelected,
    );
  }

  function trackFocus(event: FocusEvent) {
    if (!(event.target instanceof Element) || event.target.closest('dialog')) {
      return;
    }
    focusBeforeDialog = focusAreaOf(event.target, false);
  }

  function focusShownPane() {
    if (narrowPane === undefined) messageList?.focus();
    else focusPane(narrowPane);
  }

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
  const highlightTerms = $derived(archive.current.highlightTerms);
  const rowHighlightTerms = $derived(archive.current.rowHighlightTerms);
  const folderPath = $derived(archive.current.folderPath);
  const includeDeleted = $derived(archive.current.includeDeleted);
  const sort = $derived(archive.current.sort);
  const ranked = $derived(archive.current.ranked);
  const folderCounts = $derived(archive.current.folderCounts);
  const folderCountsIncludeDeleted = $derived(
    archive.current.folderCountsIncludeDeleted,
  );
  // Named apart from the `list` snippet, which would shadow it in the markup.
  const listState = $derived(archive.current.list);
  const resultCount = $derived(archive.current.resultCount);
  const warnings = $derived(archive.current.warnings);
  const selectedId = $derived(archive.current.selectedId);
  const readerRow = $derived(archive.current.readerRow);
  // Named apart from the `reader` snippet, which would shadow it in the markup.
  const readerState = reactiveState(model.reader);
  const rootName = $derived(archive.current.rootName);
  const indexOnly = $derived(archive.current.indexOnly);
  const indexOpen = $derived(archive.current.indexOpen);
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
  const listAnnouncement = $derived(archive.current.listAnnouncement);

  type FolderBanner =
    | { kind: 'index-missing' }
    | { kind: 'folder-unavailable'; problem: FolderUnavailable }
    | { kind: 'index-incomplete' }
    | { kind: 'index-only' };

  /** The one banner that offers the folder pick, if any; the reader then offers no picker of its own. */
  const folderBanner = $derived.by((): FolderBanner | undefined => {
    if (indexOnly && indexState.kind === 'missing') {
      return { kind: 'index-missing' };
    }
    if (folderUnavailable) {
      return { kind: 'folder-unavailable', problem: folderUnavailable };
    }
    if (indexUnfinished) return { kind: 'index-incomplete' };
    if (indexOnly && indexOpen) return { kind: 'index-only' };
    return undefined;
  });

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

  /** Shows the selected message: the reader screen when narrow, else a collapsed reading pane revealed and stored. */
  async function openMessage() {
    if (narrowPane !== undefined) {
      if (selectedId !== null) await showPane('reader');
      return;
    }
    if (!layout.readerCollapsed) return;
    changeLayout(toggleCollapsed(layout, 'reader'));
    // Shows the pane before anyone focuses it.
    await tick();
  }

  /** Whether the last click opened the reader screen of the narrow layout. */
  let clickOpenedReader = false;

  function openFromList() {
    clickOpenedReader = narrowPane !== undefined;
    void openMessage();
  }

  // The second click of a double-click that opened the reader would land on its links and buttons.
  function ignoreDoubleClickEnd(event: MouseEvent) {
    const followsOpen = clickOpenedReader;
    clickOpenedReader = false;
    const inReader =
      event.target instanceof Node && readerPane?.contains(event.target);
    if (!followsOpen || event.detail < 2 || !inReader) return;
    event.preventDefault();
    event.stopPropagation();
  }

  /** The open-message command: openMessage(), then focus on the reader. */
  async function readSelectedMessage() {
    await openMessage();
    readerPane?.focus();
  }

  async function focusSearch() {
    if (narrowPane !== undefined) {
      narrowPane = 'list';
      // Shows the list screen, which holds the search, before focusing it.
      await tick();
    }
    searchBar?.focusAndSelect();
  }

  function backToList() {
    if (narrowPane === undefined) messageList?.focus();
    else void showPane('list');
  }

  const commands: Record<Command, () => void> = {
    'focus-search': () => void focusSearch(),
    'next-message': () => void messageList?.move('next-message'),
    'previous-message': () => void messageList?.move('previous-message'),
    'open-message': () => void readSelectedMessage(),
    'back-to-list': backToList,
    'show-shortcuts': () => (shortcutsOpen = true),
  };

  function keydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing) return;
    const command = commandFor(event, currentFocusArea(document));
    if (!command) return;
    event.preventDefault();
    commands[command]();
  }

  function enterFolder(path: string) {
    if (narrowPane === undefined) return;
    model.selectFolder(path);
    void showPane('list');
  }

  function searchAllFolders() {
    model.selectFolder('');
    searchBar?.focus();
  }
</script>

<svelte:document
  onkeydown={keydown}
  onclickcapture={ignoreDoubleClickEnd}
  onfocusin={trackFocus}
/>

<ArchiveLayout
  {layout}
  onLayout={changeLayout}
  onLayoutPreview={previewLayout}
  onFocusLost={focusShownPane}
  shownPane={narrowPane}
  bind:readerPane
>
  {#snippet topBar()}
    <div class="top-bar" class:narrow={narrowPane !== undefined}>
      <div class="bar-group bar-title">
        {#if back}
          <button
            type="button"
            class="quiet"
            onclick={() => void showPane(back.target)}
          >
            <svg class="line-icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M10 3 5 8l5 5" />
            </svg>
            {back.label}
          </button>
        {/if}
        <img class="app-logo" data-testid="app-logo" src={logoUrl} alt="" />
        <span class="app-name" data-testid="app-name">Exhumail</span>
        <h1 data-testid="archive-name">{rootName.normalize('NFC')}</h1>
      </div>
      <div
        class="search-slot"
        hidden={narrowPane !== undefined && narrowPane !== 'list'}
      >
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
      </div>
      <div class="bar-group">
        {#if narrowPane === undefined}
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
        {/if}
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
    </div>
  {/snippet}
  {#snippet banner()}
    {#if folderBanner?.kind === 'index-missing'}
      <div class="banner" data-testid="index-missing">
        The index for this archive is gone. Open the folder to index it again.
        <FolderPicker
          testId="open-folder-again"
          label="Open folder"
          onPick={onPickFolder}
        />
      </div>
    {:else if folderBanner?.kind === 'folder-unavailable'}
      <div class="banner" data-testid="folder-unavailable" role="status">
        {describeFolderUnavailable(rootName, folderBanner.problem, indexShown)}
        <FolderPicker
          testId="open-folder-again"
          label="Open folder again"
          onPick={onPickFolder}
        />
      </div>
    {:else if folderBanner?.kind === 'index-incomplete'}
      <div class="banner" data-testid="index-incomplete">
        Indexing was not finished. Open the folder again to finish indexing.
        <FolderPicker
          testId="open-folder-again"
          label="Open folder again"
          onPick={onPickFolder}
        />
      </div>
    {:else if folderBanner?.kind === 'index-only'}
      <div class="banner" data-testid="index-only" role="status">
        {INDEX_ONLY}
        <FolderPicker
          testId="open-folder-again"
          label="Open folder again"
          onPick={onPickFolder}
        />
      </div>
    {/if}
    {#if indexOnly && reportError}
      <div class="banner" data-testid="index-report-error" role="alert">
        The folders could not be listed: {reportError}
      </div>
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
      bind:this={folderTree}
      root={tree}
      {archiveId}
      selectedPath={folderPath}
      counts={folderCounts}
      onSelect={(path: string, options?: SelectFolderOptions) =>
        model.selectFolder(path, options)}
      onOpen={enterFolder}
    />
  {/snippet}
  {#snippet list()}
    <MessageList
      bind:this={messageList}
      list={listState}
      controls={model}
      {selectedId}
      highlightTerms={rowHighlightTerms}
      {sort}
      {ranked}
      onSort={(choice: SearchSort) => model.setSort(choice)}
      {includeDeleted}
      onIncludeDeleted={(value: boolean) => model.setIncludeDeleted(value)}
      empty={emptyList}
      announcement={listAnnouncement}
      onSearchAllFolders={searchAllFolders}
      onOpen={openFromList}
      openOnClick={narrowPane !== undefined}
    />
  {/snippet}
  {#snippet reader()}
    <ReaderPane
      reader={readerState.current}
      {readerRow}
      controls={model.reader}
      {highlightTerms}
      {reindexNeedsFolder}
      bannerOffersFolder={folderBanner !== undefined}
      onReindex={() => model.startIndexing()}
      {onPickFolder}
      onSelectFolder={(path: string) => model.selectFolder(path)}
      onFocusReader={() => readerPane?.focus()}
      onFocusLost={focusShownPane}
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
      <IndexDetailsDialog
        bind:open={detailsOpen}
        {report}
        {reportError}
        counts={folderCounts}
        countsIncludeDeleted={folderCountsIncludeDeleted}
      />
    {/if}
  {/snippet}
</ArchiveLayout>

<style>
  .top-bar {
    display: flex;
    gap: 0.5rem;
    align-items: flex-start;
    padding: 0.5rem 1rem;
  }

  .bar-group {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }

  /* The bar stays on the search box row while the search options open below it. */
  .top-bar:not(.narrow) .bar-group {
    min-height: var(--search-box-height);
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

  .search-slot {
    display: flex;
    flex: 1;
    min-width: 0;
  }

  .search-slot[hidden] {
    display: none;
  }

  .narrow {
    flex-wrap: wrap;
    /* The search box has a line of its own here, so each line centers its controls. */
    align-items: center;
  }

  .narrow .search-slot {
    order: 1;
    flex-basis: 100%;
  }

  .narrow .bar-title {
    flex: 1;
    min-width: 0;
  }

  .narrow :is(.app-logo, .app-name) {
    display: none;
  }

  .narrow h1 {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .banner,
  .memory-warning {
    margin: 0;
    padding: 0.5rem 1rem;
    border-bottom: 1px solid var(--border);
  }
</style>
