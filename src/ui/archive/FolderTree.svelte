<script lang="ts">
  import { untrack } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import type { FolderNode } from '../../core/archive/model';
  import {
    browserPreferenceStore,
    readPreference,
    writePreference,
  } from '../preferences/preferences';
  import { tooltip } from '../tooltip/tooltip';
  import type { SelectFolderOptions } from './archiveViewModel';
  import { collapsedKey, parseCollapsed } from './collapsedFolders';
  import {
    nextTypedPrefix,
    treeKey,
    typeAheadTarget,
    visibleNodes,
    type TypedPrefix,
  } from './treeNavigation';

  interface Props {
    root: FolderNode;
    archiveId: string;
    /** The raw path of the selected folder; the root's is the empty string. */
    selectedPath: string;
    /** Messages per raw folder path; a folder without a row has no count. */
    counts?: ReadonlyMap<string, number>;
    onSelect: (path: string, options?: SelectFolderOptions) => void;
    /** Shows the messages of a folder chosen with a click or Enter. */
    onOpen: (path: string) => void;
  }

  const { root, archiveId, selectedPath, counts, onSelect, onOpen }: Props =
    $props();

  const store = browserPreferenceStore();
  const collapsed = new SvelteSet(
    untrack(() =>
      readPreference(store, collapsedKey(archiveId), parseCollapsed),
    ),
  );
  let tree: HTMLUListElement;
  let typed: TypedPrefix | undefined;

  const nodes = $derived(visibleNodes(root, collapsed));

  // The selected folder can sit inside a collapsed one, and the tree must stay tabbable.
  const tabStop = $derived.by(() => {
    const visible = new Set(nodes.map(({ path }) => path));
    let path = selectedPath;
    while (!visible.has(path) && path !== '') {
      path = path.slice(0, Math.max(path.lastIndexOf('/'), 0));
    }
    return path;
  });

  function setCollapsed(path: string, value: boolean) {
    if (value) collapsed.add(path);
    else collapsed.delete(path);
    writePreference(store, collapsedKey(archiveId), [...collapsed]);
  }

  const itemOf = (target: EventTarget | null) =>
    target instanceof Element
      ? target.closest<HTMLElement>('[role="treeitem"]')
      : null;

  function focusItem(path: string) {
    const items = tree.querySelectorAll<HTMLElement>('[role="treeitem"]');
    [...items].find((item) => item.dataset.path === path)?.focus();
  }

  /** Focuses the tree's tab stop, the selected folder. */
  export function focus() {
    focusItem(tabStop);
  }

  function click(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    const item = itemOf(event.target);
    if (item?.dataset.path === undefined) return;
    if (event.target.closest('[data-folder-toggle]')) {
      setCollapsed(item.dataset.path, !collapsed.has(item.dataset.path));
    } else if (event.target.closest('[data-folder-row]')) {
      onSelect(item.dataset.path);
      focusItem(item.dataset.path);
      onOpen(item.dataset.path);
    }
  }

  // `/` and `?` stay the app's shortcuts, and Space keeps its own meaning.
  const UNTYPED_KEYS = new Set([' ', '/', '?']);

  function typeAhead(event: KeyboardEvent, focused: string) {
    if (event.key.length !== 1 || UNTYPED_KEYS.has(event.key)) return;
    typed = nextTypedPrefix(typed, event.key, event.timeStamp);
    const target = typeAheadTarget(nodes, focused, typed.text);
    if (target === undefined) return;
    event.preventDefault();
    onSelect(target, { viaKeyboard: true });
    focusItem(target);
  }

  function keydown(event: KeyboardEvent) {
    const path = itemOf(event.target)?.dataset.path;
    if (path === undefined || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      onOpen(path);
      return;
    }
    const action = treeKey(nodes, path, event.key);
    if (action.kind === 'none') {
      typeAhead(event, path);
      return;
    }
    event.preventDefault();
    if (action.kind === 'focus') {
      onSelect(action.path, { viaKeyboard: true });
      focusItem(action.path);
    } else {
      setCollapsed(action.path, action.kind === 'collapse');
    }
  }
</script>

{#snippet branch(node: FolderNode, depth: number)}
  {@const count = counts?.get(node.path)}
  {@const parent = node.children.length > 0}
  <li
    role="treeitem"
    data-testid="folder"
    data-depth={depth}
    data-path={node.path}
    aria-level={depth + 1}
    aria-selected={node.path === selectedPath}
    aria-expanded={parent ? !collapsed.has(node.path) : undefined}
    tabindex={node.path === tabStop ? 0 : -1}
  >
    <div class="row" data-testid="folder-select" data-folder-row>
      <span
        class="toggle"
        data-testid={parent ? 'folder-toggle' : undefined}
        data-folder-toggle={parent ? '' : undefined}
        aria-hidden="true"
      >
        {#if parent}{collapsed.has(node.path) ? '▸' : '▾'}{/if}
      </span>
      <span
        class="name"
        data-testid="folder-name"
        dir="auto"
        use:tooltip={{
          text: node.name,
          onlyWhenTruncated: true,
          focusWithin: '[role="treeitem"]',
        }}
      >
        {node.name}
      </span>
      {#if count !== undefined}
        <span class="count muted" data-testid="folder-count">{count}</span>
      {/if}
    </div>
    {#if parent}
      <ul role="group" hidden={collapsed.has(node.path)}>
        {#each node.children as child (child.path)}
          {@render branch(child, depth + 1)}
        {/each}
      </ul>
    {/if}
  </li>
{/snippet}

<ul
  role="tree"
  aria-label="Folders"
  data-testid="folder-tree"
  data-focus-area="tree"
  bind:this={tree}
  onclick={click}
  onkeydown={keydown}
>
  {@render branch(root, 0)}
</ul>

<style>
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  ul ul {
    padding-left: 1rem;
  }

  li {
    outline-offset: -2px;
  }

  li:focus-visible {
    outline: none;
  }

  .row {
    display: flex;
    gap: 0.25rem;
    align-items: center;
    padding: 0.2rem 0.5rem;
    cursor: default;
  }

  /* The fill alone does not stand out 3:1 from the pane, so the selection keeps a ring without the focus ring. */
  li[aria-selected='true'] > .row {
    background: var(--selected-inactive);
    outline: 2px solid var(--muted);
    outline-offset: -2px;
  }

  ul:focus-within li[aria-selected='true'] > .row {
    background: var(--selected);
  }

  /* Comes after the selection rules so the focus ring wins over the selection ring. */
  li:focus-visible > .row {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  .toggle {
    flex: none;
    width: 1rem;
    text-align: center;
    color: var(--muted);
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .count {
    flex: none;
    font-size: var(--text-xs);
  }
</style>
