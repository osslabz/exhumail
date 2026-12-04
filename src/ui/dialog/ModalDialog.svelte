<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** Opens the dialog with showModal() when it turns true; set false when the dialog closes. */
    open: boolean;
    testId: string;
    /** Rendered as the dialog's h2, which then names it. */
    heading?: string;
    /** Id of the element that names a dialog without a heading. */
    labelledBy?: string;
    describedBy?: string;
    /** The widest the dialog grows, a CSS length; 90vw caps it. */
    maxWidth?: string;
    /** Receives the dialog's returnValue, '' unless a form button with a value closed it. */
    onClose?: (returnValue: string) => void;
    children: Snippet;
  }

  let {
    open = $bindable(),
    testId,
    heading,
    labelledBy,
    describedBy,
    maxWidth = '32rem',
    onClose,
    children,
  }: Props = $props();

  const headingId = $props.id();

  let dialog: HTMLDialogElement;

  // The browser closes the dialog itself on Escape and on a form's buttons.
  $effect(() => {
    if (open && !dialog.open) {
      // Escape leaves the previous answer in place, so each ask starts from no answer.
      dialog.returnValue = '';
      dialog.showModal();
    }
  });

  function close() {
    open = false;
    onClose?.(dialog.returnValue);
  }
</script>

<dialog
  bind:this={dialog}
  data-testid={testId}
  aria-labelledby={heading ? headingId : labelledBy}
  aria-describedby={describedBy}
  style:--dialog-max-width={maxWidth}
  onclose={close}
>
  {#if heading}
    <h2 id={headingId}>{heading}</h2>
  {/if}
  {@render children()}
</dialog>

<style>
  dialog {
    max-width: min(var(--dialog-max-width), 90vw);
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
</style>
