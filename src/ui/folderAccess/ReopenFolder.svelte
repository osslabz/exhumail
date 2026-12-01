<script lang="ts">
  import { describeError } from '../../core/errors';
  import type { FolderSource } from '../../worker/api';
  import { pickDirectory, supportsDirectoryPicker } from './directoryPicker';
  import { pickedFolderFromFiles } from './pickedFolder';

  interface Props {
    /** Test id of the button; the input and the error add `-input` and `-error`. */
    testId: string;
    label: string;
    onpick: (source: FolderSource) => void;
  }

  const { testId, label, onpick }: Props = $props();

  let input: HTMLInputElement;
  let failure = $state<string>();

  async function choose(): Promise<void> {
    failure = undefined;
    if (!supportsDirectoryPicker()) {
      input.click();
      return;
    }
    try {
      const handle = await pickDirectory(
        window.showDirectoryPicker!.bind(window),
      );
      if (handle) onpick({ kind: 'handle', handle });
    } catch (error) {
      failure = describeError(error);
    }
  }

  function chosen(): void {
    const folder = pickedFolderFromFiles(input.files ?? []);
    input.value = '';
    if (folder) onpick({ kind: 'files', ...folder });
  }
</script>

<button type="button" data-testid={testId} onclick={choose}>{label}</button>
<input
  type="file"
  webkitdirectory
  data-testid="{testId}-input"
  tabindex="-1"
  aria-hidden="true"
  class="visually-hidden"
  bind:this={input}
  onchange={chosen}
/>
{#if failure !== undefined}
  <p data-testid="{testId}-error" role="alert">
    Exhumail could not open the folder: {failure}
  </p>
{/if}
