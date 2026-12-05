<script lang="ts">
  import type { StorageMode } from '../../worker/api';
  import ModalDialog from '../dialog/ModalDialog.svelte';

  interface Props {
    name: string;
    storageMode: StorageMode;
    open: boolean;
    onanswer: (accepted: boolean) => void;
  }

  const { name, storageMode, open, onanswer }: Props = $props();
</script>

<ModalDialog
  {open}
  testId="remove-archive-dialog"
  labelledBy="remove-archive-question"
  describedBy="remove-archive-explanation"
  onClose={(value) => onanswer(value === 'remove')}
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
</ModalDialog>
