<script lang="ts">
  import ModalDialog from '../dialog/ModalDialog.svelte';
  import {
    describeFolderMismatch,
    type FolderMismatch,
  } from './folderMismatch';

  interface Props {
    mismatch: FolderMismatch | undefined;
    onanswer: (accepted: boolean) => void;
  }

  const { mismatch, onanswer }: Props = $props();

  const text = $derived(mismatch && describeFolderMismatch(mismatch));
</script>

<ModalDialog
  open={mismatch !== undefined}
  testId="folder-mismatch-dialog"
  labelledBy="folder-mismatch-question"
  onClose={(value) => onanswer(value === 'accept')}
>
  {#if text}
    <form method="dialog">
      <p id="folder-mismatch-question">{text.question}</p>
      <button value="cancel">{text.decline}</button>
      <button
        class="primary"
        value="accept"
        data-testid="folder-mismatch-accept"
      >
        {text.accept}
      </button>
    </form>
  {/if}
</ModalDialog>
