<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import {
    gridColumns,
    LAYOUT_MIN_WIDTH,
    keyResize,
    resizePane,
    splitterBounds,
    toggleCollapsed,
    type PaneLayout,
    type SplitterId,
  } from './paneLayout';
  import { paneHidden, type ArchivePane } from './narrowPane';
  import Splitter from './Splitter.svelte';

  interface Props {
    layout: PaneLayout;
    onLayout: (layout: PaneLayout) => void;
    /** Shows a drag's layout on every move; the release saves it through onLayout. */
    onLayoutPreview: (layout: PaneLayout) => void;
    /** Called when the pane that held focus is hidden. */
    onFocusLost: () => void;
    /** In the narrow layout, the one pane on screen; absent in the wide layout. */
    shownPane?: ArchivePane;
    readerPane?: HTMLElement;
    topBar: Snippet;
    banner?: Snippet;
    folders: Snippet;
    list: Snippet;
    reader: Snippet;
    statusBar: Snippet;
  }

  let {
    layout,
    onLayout,
    onLayoutPreview,
    onFocusLost,
    shownPane,
    readerPane = $bindable(),
    topBar,
    banner,
    folders,
    list,
    reader,
    statusBar,
  }: Props = $props();

  let containerWidth = $state(window.innerWidth);

  const resizeTo = (splitter: SplitterId) => (width: number) =>
    onLayoutPreview(resizePane(layout, splitter, width, containerWidth));

  const narrow = $derived(shownPane !== undefined);

  let foldersPane: HTMLElement;
  let listPane: HTMLElement;
  let focusLost = false;

  // Before the DOM updates, so the pane being hidden still holds the focus.
  $effect.pre(() => {
    const hidden = [
      paneHidden('folders', layout, shownPane) ? foldersPane : undefined,
      paneHidden('list', layout, shownPane) ? listPane : undefined,
      paneHidden('reader', layout, shownPane) ? readerPane : undefined,
    ];
    untrack(() => {
      focusLost = hidden.some((pane) => pane?.contains(document.activeElement));
    });
  });

  $effect(() => {
    void layout;
    void shownPane;
    untrack(() => {
      if (!focusLost) return;
      focusLost = false;
      onFocusLost();
    });
  });

  const settle = () => onLayout(layout);

  const resizeByKey =
    (splitter: SplitterId) => (key: Parameters<typeof keyResize>[2]) =>
      onLayout(keyResize(layout, splitter, key, containerWidth));
</script>

<div
  class="layout"
  class:narrow
  style:grid-template-columns={narrow
    ? undefined
    : gridColumns(layout, containerWidth)}
  style:min-width={narrow ? undefined : `${LAYOUT_MIN_WIDTH}px`}
  bind:clientWidth={containerWidth}
>
  <header>
    <div class="top-bar">{@render topBar()}</div>
    {#if banner}
      <div class="banner">{@render banner()}</div>
    {/if}
  </header>
  <nav
    id="pane-folders"
    class="pane folders"
    data-testid="folders-pane"
    aria-label="Folders"
    bind:this={foldersPane}
    hidden={paneHidden('folders', layout, shownPane)}
  >
    {@render folders()}
  </nav>
  <main>
    <div class="splitter-slot after-folders" hidden={narrow}>
      <Splitter
        id="folders"
        bounds={splitterBounds(layout, 'folders', containerWidth)}
        controls="pane-folders"
        label="Resize folder pane"
        onResize={resizeTo('folders')}
        onResizeEnd={settle}
        onKey={resizeByKey('folders')}
        onToggle={() => onLayout(toggleCollapsed(layout, 'folders'))}
      />
    </div>
    <section
      id="pane-list"
      class="pane list"
      data-testid="list-pane"
      aria-label="Messages"
      bind:this={listPane}
      hidden={paneHidden('list', layout, shownPane)}
    >
      {@render list()}
    </section>
    <div
      class="splitter-slot after-list"
      hidden={narrow || layout.readerCollapsed}
    >
      <Splitter
        id="list"
        bounds={splitterBounds(layout, 'list', containerWidth)}
        controls="pane-list"
        label="Resize message list"
        onResize={resizeTo('list')}
        onResizeEnd={settle}
        onKey={resizeByKey('list')}
      />
    </div>
    <!-- The pane is a focusable region so that its keys scroll it. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <section
      class="pane reader"
      data-testid="reader-pane"
      data-focus-area="reader"
      aria-label="Message"
      tabindex="0"
      bind:this={readerPane}
      hidden={paneHidden('reader', layout, shownPane)}
    >
      {@render reader()}
    </section>
  </main>
  <div class="status-bar">{@render statusBar()}</div>
</div>

<style>
  header,
  main {
    display: contents;
  }

  .layout {
    display: grid;
    grid-template-rows: auto auto minmax(0, 1fr) auto;
    min-height: 0;
  }

  .top-bar,
  .banner,
  .status-bar {
    grid-column: 1 / -1;
  }

  .top-bar {
    grid-row: 1;
    border-bottom: 1px solid var(--border);
  }

  .banner {
    grid-row: 2;
  }

  .status-bar {
    grid-row: 4;
    border-top: 1px solid var(--border);
  }

  .pane,
  .splitter-slot {
    grid-row: 3;
    min-width: 0;
    min-height: 0;
  }

  .folders {
    grid-column: 1;
  }

  .after-folders {
    grid-column: 2;
  }

  .list {
    grid-column: 3;
  }

  .after-list {
    grid-column: 4;
  }

  .reader {
    grid-column: 5;
  }

  .pane {
    overflow: auto;
    background: var(--pane);
  }

  .narrow {
    grid-template-columns: minmax(0, 1fr);
  }

  .narrow .pane {
    grid-column: 1;
  }
</style>
