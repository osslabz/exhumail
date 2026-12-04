<script lang="ts">
  import ModalDialog from '../dialog/ModalDialog.svelte';

  interface Props {
    open: boolean;
    onanswer: (accepted: boolean) => void;
  }

  const { open, onanswer }: Props = $props();
</script>

<ModalDialog
  {open}
  testId="folder-mismatch-dialog"
  labelledBy="folder-mismatch-question"
  onClose={(value) => onanswer(value === 'accept')}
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
</ModalDialog>
