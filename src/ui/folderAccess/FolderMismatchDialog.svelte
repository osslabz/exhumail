<script lang="ts">
  interface Props {
    open: boolean;
    onanswer: (accepted: boolean) => void;
  }

  const { open, onanswer }: Props = $props();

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
  data-testid="folder-mismatch-dialog"
  aria-labelledby="folder-mismatch-question"
  onclose={() => onanswer(dialog.returnValue === 'accept')}
>
  <form method="dialog">
    <p id="folder-mismatch-question">
      This folder isn't the one this archive was made from. Use it anyway?
    </p>
    <button value="cancel">Cancel</button>
    <button class="primary" value="accept" data-testid="folder-mismatch-accept">
      Use this folder
    </button>
  </form>
</dialog>
