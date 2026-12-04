<script lang="ts">
  import type * as Comlink from 'comlink';
  import { onMount, untrack } from 'svelte';
  import logoUrl from '../../../public/icon.svg';
  import {
    exceedsMemoryModeLimit,
    type ScanResult,
  } from '../../core/archive/model';
  import type { AppWorkerApi, FolderSource } from '../../worker/api';
  import { requestPersistenceOnce } from '../storage/persistence';
  import type { ArchiveRecord } from '../archives/archiveStore';
  import { describeScan } from './describeScan';
  import IndexDetailsDialog from './IndexDetailsDialog.svelte';
  import { IndexLifecycle } from './indexLifecycle';
  import IndexStatus from './IndexStatus.svelte';
  import type { IndexView } from './indexState';
  import { isIndexUnfinished, summarizeIssues } from './indexText';
  import StorageUsage from './StorageUsage.svelte';
  import { formatBytes } from './formatBytes';
  import FolderTree from './FolderTree.svelte';
  import { folderOptions } from './folderOptions';
  import { folderTreeFromReport } from './indexedTree';
  import { folderNameAt } from './treeNavigation';
  import {
    hasRankedTerms,
    type SearchSort,
  } from '../../core/query/compileQuery';
  import { parseQuery } from '../../core/query/parseQuery';
  import { describeEmptyList } from '../list/emptyList';
  import { describeMessageCount } from '../list/rowText';
  import { localTimeZone } from '../text/formatDate';
  import { effectiveSort } from '../list/listSort';
  import MessageList from '../list/MessageList.svelte';
  import {
    LIST_REFRESH_MS,
    MessageListModel,
    type ListFilter,
  } from '../list/messageListModel';
  import ShortcutsDialog from '../keyboard/ShortcutsDialog.svelte';
  import {
    commandFor,
    READER_SELECT_DELAY_MS,
    type Command,
    type FocusArea,
  } from '../keyboard/shortcuts';
  import ReopenFolder from '../folderAccess/ReopenFolder.svelte';
  import ReaderPane from '../reader/ReaderPane.svelte';
  import { ReaderModel } from '../reader/readerModel';
  import { reactiveState } from '../reactiveState';
  import SearchBar from '../search/SearchBar.svelte';
  import { debounce, throttle } from '../timing';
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

  const PROGRESS_INTERVAL_MS = 100;
  const FIRST_ROW = { start: 0, end: 1 };
  // Arrowing through folders must not queue a search for every folder passed.
  const FOLDER_KEY_DELAY_MS = 100;

  interface Props {
    worker: Comlink.Remote<AppWorkerApi>;
    archiveId: string;
    /** Absent while the archive's folder isn't open: the view then reads the index alone. */
    scan?: ScanResult;
    record?: ArchiveRecord;
    storageMode: 'opfs-sahpool' | 'memory';
    indexInMemoryConfirmed: boolean;
    onconfirmmemory: () => void;
    onclose: () => void;
    onpickfolder: (source: FolderSource) => void;
  }

  const {
    worker,
    archiveId,
    scan,
    record,
    storageMode,
    indexInMemoryConfirmed,
    onconfirmmemory,
    onclose,
    onpickfolder,
  }: Props = $props();

  const preferenceStore = browserPreferenceStore();
  let layout = $state<PaneLayout>(
    readPreference(preferenceStore, LAYOUT_KEY, parseLayout) ?? DEFAULT_LAYOUT,
  );

  function changeLayout(next: PaneLayout, persist = true) {
    layout = next;
    if (persist) writePreference(preferenceStore, LAYOUT_KEY, next);
  }

  let query = $state('');
  let selectedFolder = $state('');
  let includeDeleted = $state(false);
  let sortChoice = $state<SearchSort>('relevance');
  let selectedId = $state<number | null>(null);
  let listRevision = $state(0);
  let folderCounts = $state<ReadonlyMap<string, number>>();
  let messageList = $state<{
    focus(): void;
    move(direction: 'next-message' | 'previous-message'): Promise<void>;
    resetScroll(): void;
    refresh(): Promise<void>;
  }>();
  let closed = false;
  let delayNextFilter = false;
  let searchBar = $state<{ focus(): void; focusAndSelect(): void }>();
  let readerPane = $state<HTMLElement>();
  let folderCountsRequest = 0;

  // The view is made for one archive, so the initial worker is the one to use.
  const model = untrack(
    () =>
      new MessageListModel(
        (filter, offset, limit, withTotal) =>
          worker.search({
            query: filter.query,
            sort: filter.sort,
            offset,
            limit,
            includeDeleted: filter.includeDeleted,
            withTotal,
            folderPath: filter.folderPath ?? undefined,
            timeZone: localTimeZone(),
          }),
        () => (listRevision += 1),
      ),
  );

  const ranked = $derived(hasRankedTerms(parseQuery(query).ast));
  const sort = $derived(effectiveSort(sortChoice, ranked));
  const filter = $derived<ListFilter>({
    query,
    folderPath: selectedFolder === '' ? null : selectedFolder,
    includeDeleted,
    sort,
  });
  let view = $state.raw<IndexView>({ state: { kind: 'idle' } });
  const rootName = $derived(record?.rootName ?? scan?.tree.name ?? archiveId);
  const indexOnly = $derived(scan === undefined);
  const tree = $derived(
    scan?.tree ??
      folderTreeFromReport(rootName, view.report ?? { sources: [] }),
  );
  const searchFolders = $derived(folderOptions(tree));
  const folderLabel = (path: string | null) =>
    path === null || path === '' ? null : folderNameAt(tree, path);
  const scopeName = $derived(folderLabel(selectedFolder));
  const shownFilter = $derived.by(() => {
    void listRevision;
    return model.filter;
  });
  const resultCount = $derived.by(() => {
    void listRevision;
    const total = model.total;
    return total === undefined || model.searching
      ? null
      : describeMessageCount(total);
  });
  const warnings = $derived.by(() => {
    void listRevision;
    return model.searching ? [] : model.warnings;
  });

  let indexOpened = $state(false);
  let storageRefresh = $state(0);
  let detailsOpen = $state(false);
  let shortcutsOpen = $state(false);

  // The view is made for one archive, so the initial worker and id are the ones to use.
  const lifecycle = untrack(
    () =>
      new IndexLifecycle(worker, {
        archiveId,
        existingOnly: scan === undefined,
        indexInMemoryConfirmed: () => indexInMemoryConfirmed,
        progressIntervalMs: PROGRESS_INTERVAL_MS,
        onChange: (next) => {
          if (next.report !== view.report) storageRefresh += 1;
          view = next;
        },
      }),
  );

  // The view is made for one archive, so the initial worker is the one to use.
  const readerModel = untrack(() => new ReaderModel(worker));
  const readerState = reactiveState(readerModel);

  // The worker can want the confirmation even where the scan alone did not call for it.
  const showMemoryWarning = $derived(
    scan !== undefined &&
      !indexInMemoryConfirmed &&
      (view.state.kind === 'needs-memory-confirmation' ||
        (storageMode === 'memory' && exceedsMemoryModeLimit(scan.counts))),
  );

  const emptyList = $derived(
    describeEmptyList({
      query: shownFilter?.query ?? query,
      indexing: view.state.kind === 'running',
      folderName: shownFilter ? folderLabel(shownFilter.folderPath) : scopeName,
    }),
  );

  const problemCount = $derived(
    view.report
      ? summarizeIssues(view.report).reduce((sum, { count }) => sum + count, 0)
      : 0,
  );

  const indexUnfinished = $derived(
    indexOnly && view.report !== undefined && isIndexUnfinished(view.report),
  );

  function startIndexing() {
    if (scan === undefined) return;
    if (storageMode === 'opfs-sahpool') {
      void requestPersistenceOnce(navigator.storage);
    }
    void lifecycle.run().then(() => {
      if (closed) return;
      readerModel.reload();
      void reloadFolderCounts(includeDeleted);
      void messageList?.refresh();
    });
  }

  async function reloadFolderCounts(withDeleted: boolean) {
    const request = ++folderCountsRequest;
    try {
      const counts = await worker.listFolders({ includeDeleted: withDeleted });
      if (request !== folderCountsRequest || closed) return;
      folderCounts = new Map(counts.map((c) => [c.folderPath, c.messages]));
    } catch {
      // The counts only decorate the tree, so a failed read keeps the last ones.
    }
  }

  const refreshWhileIndexing = throttle(
    () => void messageList?.refresh(),
    LIST_REFRESH_MS,
  );

  function close() {
    lifecycle.dispose();
    onclose();
  }

  onMount(() => {
    void lifecycle.open().then((opened) => (indexOpened = opened));
    return () => {
      closed = true;
      refreshWhileIndexing.cancel();
      applyFilterLater.cancel();
      showSelectedLater.cancel();
      lifecycle.dispose();
      readerModel.dispose();
    };
  });

  function applyFilter(next: ListFilter) {
    messageList?.resetScroll();
    void model.setFilter(next, FIRST_ROW);
  }

  const applyFilterLater = debounce(applyFilter, FOLDER_KEY_DELAY_MS);

  // Holding a key through the list must not read every message passed.
  const showSelectedLater = debounce(
    (id: number | null) => readerModel.show(id),
    READER_SELECT_DELAY_MS,
  );

  $effect(() => {
    showSelectedLater(selectedId);
  });

  const NON_TEXT_INPUT_TYPES = [
    'button',
    'checkbox',
    'color',
    'file',
    'hidden',
    'image',
    'radio',
    'range',
    'reset',
    'submit',
  ];
  const TEXT_ENTRY_CONTROLS = [
    `input${NON_TEXT_INPUT_TYPES.map((type) => `:not([type="${type}" i])`).join('')}`,
    'textarea',
    'select',
    '[contenteditable]:not([contenteditable="false" i])',
  ].join(', ');

  function focusAreaOf(active: Element | null): FocusArea {
    if (document.querySelector('dialog:modal')) return 'dialog';
    if (!active) return 'other';
    const inside = (testId: string) =>
      active.closest(`[data-testid="${testId}"]`) !== null;
    if (inside('search-input')) return 'search';
    if (inside('advanced-search') || active.matches(TEXT_ENTRY_CONTROLS)) {
      return 'text-field';
    }
    if (inside('folder-tree')) return 'tree';
    if (inside('message-list')) return 'list';
    if (inside('reader-pane')) return 'reader';
    return 'other';
  }

  const commands: Record<Command, () => void> = {
    'focus-search': () => searchBar?.focusAndSelect(),
    'next-message': () => void messageList?.move('next-message'),
    'previous-message': () => void messageList?.move('previous-message'),
    'open-message': () => readerPane?.focus(),
    'back-to-list': () => messageList?.focus(),
    'show-shortcuts': () => (shortcutsOpen = true),
  };

  function keydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing) return;
    const command = commandFor(event, focusAreaOf(document.activeElement));
    if (!command) return;
    event.preventDefault();
    commands[command]();
  }

  function selectFolder(path: string, viaKeyboard: boolean) {
    if (path === selectedFolder) return;
    delayNextFilter = viaKeyboard;
    selectedFolder = path;
  }

  function searchAllFolders() {
    selectFolder('', false);
    searchBar?.focus();
  }

  // Every filter change starts over at the top of the list.
  $effect(() => {
    if (!indexOpened) return;
    const next = filter;
    untrack(() => {
      if (delayNextFilter) {
        delayNextFilter = false;
        applyFilterLater(next);
      } else {
        applyFilterLater.cancel();
        applyFilter(next);
      }
    });
  });

  $effect(() => {
    if (!indexOpened) return;
    const withDeleted = includeDeleted;
    untrack(() => void reloadFolderCounts(withDeleted));
  });

  $effect(() => {
    if (view.state.kind === 'running' && view.progress) {
      untrack(refreshWhileIndexing);
    }
  });

  // Indexing waits for the user's answer to the memory warning.
  $effect(() => {
    if (indexOpened && scan !== undefined && !showMemoryWarning) {
      untrack(startIndexing);
    }
  });
</script>

<svelte:document onkeydown={keydown} />

<ArchiveLayout
  {layout}
  onLayout={changeLayout}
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
        onQuery={(text: string) => (query = text)}
        {scopeName}
        onClearScope={() => selectFolder('', false)}
        {warnings}
        folders={searchFolders}
        folderPath={selectedFolder === '' ? null : selectedFolder}
        onFolder={(path: string | null) => selectFolder(path ?? '', false)}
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
        <svg viewBox="0 0 16 16" aria-hidden="true">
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
        <svg viewBox="0 0 16 16" aria-hidden="true">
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
        <svg viewBox="0 0 16 16" aria-hidden="true">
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
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      </button>
    </div>
  {/snippet}
  {#snippet banner()}
    {#if indexOnly && view.state.kind === 'missing'}
      <p class="banner" data-testid="index-missing">
        The index for this archive is gone. Open the folder to index it again.
        <ReopenFolder
          testId="open-folder-again"
          label="Open folder"
          onpick={onpickfolder}
        />
      </p>
    {:else if indexUnfinished}
      <p class="banner" data-testid="index-incomplete">
        Indexing was not finished. Open the folder again to finish indexing.
        <ReopenFolder
          testId="open-folder-again"
          label="Open folder again"
          onpick={onpickfolder}
        />
      </p>
    {/if}
    {#if indexOnly && view.reportError}
      <p class="banner" data-testid="index-report-error" role="alert">
        The folders could not be listed: {view.reportError}
      </p>
    {/if}
    {#if showMemoryWarning && scan}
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
    <FolderTree
      root={tree}
      {archiveId}
      selectedPath={selectedFolder}
      counts={folderCounts}
      onSelect={selectFolder}
    />
  {/snippet}
  {#snippet list()}
    <MessageList
      bind:this={messageList}
      {model}
      revision={listRevision}
      {selectedId}
      onSelect={(id: number) => (selectedId = id)}
      {sort}
      {ranked}
      onSort={(choice: SearchSort) => (sortChoice = choice)}
      {includeDeleted}
      onIncludeDeleted={(value: boolean) => (includeDeleted = value)}
      empty={emptyList}
      onSearchAllFolders={searchAllFolders}
    />
  {/snippet}
  {#snippet reader()}
    <ReaderPane
      reader={readerState.current}
      controls={readerModel}
      {query}
      onReindex={startIndexing}
      onPickFolder={onpickfolder}
      onSelectFolder={(path: string) => selectFolder(path, false)}
    />
  {/snippet}
  {#snippet statusBar()}
    <StatusBar {storageMode} scanSummary={scan && describeScan(scan.counts)}>
      {#snippet index()}
        <IndexStatus
          state={view.state}
          progress={view.progress}
          {problemCount}
          hasDetails={view.report !== undefined ||
            view.reportError !== undefined}
          oncancel={() => lifecycle.cancel()}
          onresume={startIndexing}
          onshowdetails={() => (detailsOpen = true)}
        />
      {/snippet}
      {#snippet storageUsage()}
        <StorageUsage storage={navigator.storage} refresh={storageRefresh} />
      {/snippet}
    </StatusBar>
    {#if view.report || view.reportError}
      <IndexDetailsDialog
        bind:open={detailsOpen}
        report={view.report}
        reportError={view.reportError}
      />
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
    font-size: 1rem;
    font-weight: 600;
  }

  h1 {
    margin: 0;
    font-size: 1rem;
  }

  .banner,
  .memory-warning {
    margin: 0;
    padding: 0.5rem 1rem;
    border-bottom: 1px solid var(--border);
  }
</style>
