<script lang="ts">
  import { SHORTCUTS } from './shortcuts';

  interface Props {
    open: boolean;
  }

  let { open = $bindable() }: Props = $props();

  let dialog: HTMLDialogElement;

  // The browser closes the dialog itself on Escape and on the Close button.
  $effect(() => {
    if (open && !dialog.open) dialog.showModal();
  });
</script>

<dialog
  bind:this={dialog}
  data-testid="shortcuts-dialog"
  aria-labelledby="shortcuts-heading"
  onclose={() => (open = false)}
>
  <h2 id="shortcuts-heading">Keyboard shortcuts</h2>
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
</dialog>

<style>
  dialog {
    max-width: min(32rem, 90vw);
    max-height: 80vh;
    overflow: auto;
    color: var(--fg);
    background: var(--bg);
    border: 1px solid var(--border);
  }

  dialog::backdrop {
    background: var(--backdrop);
  }

  h2 {
    margin-top: 0;
  }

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
    border-radius: 0.25rem;
  }

  .note {
    color: var(--muted);
  }
</style>
