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
  import Splitter from './Splitter.svelte';

  interface Props {
    layout: PaneLayout;
    onLayout: (layout: PaneLayout) => void;
    /** Shows a drag's layout on every move; the release saves it through onLayout. */
    onLayoutPreview: (layout: PaneLayout) => void;
    /** Called when the pane that held focus collapses. */
    onFocusList: () => void;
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
    onFocusList,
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

  let foldersPane: HTMLElement;
  let focusLost = false;

  // Before the DOM updates, so the collapsing pane still holds the focus.
  $effect.pre(() => {
    const hidden = [
      layout.foldersCollapsed ? foldersPane : undefined,
      layout.readerCollapsed ? readerPane : undefined,
    ];
    untrack(() => {
      focusLost = hidden.some((pane) => pane?.contains(document.activeElement));
    });
  });

  $effect(() => {
    void layout;
    untrack(() => {
      if (!focusLost) return;
      focusLost = false;
      onFocusList();
    });
  });

  const settle = () => onLayout(layout);

  const resizeByKey =
    (splitter: SplitterId) => (key: Parameters<typeof keyResize>[2]) =>
      onLayout(keyResize(layout, splitter, key, containerWidth));
</script>

<div
  class="layout"
  style:grid-template-columns={gridColumns(layout, containerWidth)}
  style:min-width="{LAYOUT_MIN_WIDTH}px"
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
    hidden={layout.foldersCollapsed}
  >
    {@render folders()}
  </nav>
  <main>
    <div class="splitter-slot after-folders">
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
    >
      {@render list()}
    </section>
    <div class="splitter-slot after-list" hidden={layout.readerCollapsed}>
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
      hidden={layout.readerCollapsed}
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
</style>
