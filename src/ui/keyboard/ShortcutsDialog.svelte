<script lang="ts">
  import ModalDialog from '../dialog/ModalDialog.svelte';
  import { SHORTCUTS } from './shortcuts';

  interface Props {
    open: boolean;
  }

  let { open = $bindable() }: Props = $props();
</script>

<ModalDialog bind:open testId="shortcuts-dialog" heading="Keyboard shortcuts">
  <ul>
    {#each SHORTCUTS as { keys, description } (description)}
      <li data-testid="shortcut-row">
        <span class="keys">
          {#each keys as key, index (key)}
            {#if index > 0}<span aria-hidden="true"> or </span>{/if}
            <kbd>{key}</kbd>
          {/each}
        </span>
        <span>{description}</span>
      </li>
    {/each}
  </ul>
  <p class="note" data-testid="shortcut-frame-note">
    Keys typed inside a message body stay there. Press Tab or click outside the
    message to use these keys again.
  </p>
  <form method="dialog">
    <button type="submit">Close</button>
  </form>
</ModalDialog>

<style>
  ul {
    padding: 0;
    margin: 0;
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: 12rem 1fr;
    gap: 1rem;
    padding: 0.25rem 0;
    border-bottom: 1px solid var(--border);
  }

  kbd {
    padding: 0.05rem 0.4rem;
    font-family: inherit;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }

  .note {
    color: var(--muted);
  }
</style>
