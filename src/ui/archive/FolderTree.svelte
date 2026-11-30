<script lang="ts">
  import type { FolderNode } from '../../core/archive/model';

  const { root }: { root: FolderNode } = $props();
</script>

{#snippet branch(node: FolderNode, depth: number)}
  <li data-testid="folder" data-depth={depth}>
    <span data-testid="folder-name">{node.name}</span>
    {#if node.children.length > 0}
      <ul>
        {#each node.children as child (child.path)}
          {@render branch(child, depth + 1)}
        {/each}
      </ul>
    {/if}
  </li>
{/snippet}

<ul data-testid="folder-tree">
  {@render branch(root, 0)}
</ul>

<style>
  ul {
    margin: 0;
    padding-left: 1rem;
    list-style: none;
  }
</style>
