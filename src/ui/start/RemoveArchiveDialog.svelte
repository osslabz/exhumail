<script lang="ts">
  interface Props {
    name: string;
    storageMode: 'opfs-sahpool' | 'memory';
    open: boolean;
    onanswer: (accepted: boolean) => void;
  }

  const { name, storageMode, open, onanswer }: Props = $props();

  let dialog: HTMLDialogElement;

  $effect(() => {
    if (open && !dialog.open) {
      // Escape leaves the previous answer in place, so each ask starts from no answer.
      dialog.returnValue = '';
      dialog.showModal();
    }
  });
</script>

<dialog
  bind:this={dialog}
  data-testid="remove-archive-dialog"
  aria-labelledby="remove-archive-question"
  aria-describedby="remove-archive-explanation"
  onclose={() => onanswer(dialog.returnValue === 'remove')}
>
  <form method="dialog">
    <p id="remove-archive-question">
      Remove {name.normalize('NFC')} from Exhumail?
    </p>
    <p id="remove-archive-explanation">
      {storageMode === 'opfs-sahpool'
        ? 'Exhumail deletes its index and forgets the folder in this browser.'
        : 'Exhumail forgets the folder in this browser.'}
      Your mail files are not touched.
    </p>
    <!-- Enter right after opening must cancel, the safe answer to a destructive question. -->
    <!-- svelte-ignore a11y_autofocus -->
    <button value="cancel" autofocus>Cancel</button>
    <button class="primary" value="remove" data-testid="remove-archive-confirm">
      Remove
    </button>
  </form>
</dialog>
