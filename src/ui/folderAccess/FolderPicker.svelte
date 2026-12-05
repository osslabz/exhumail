<script lang="ts">
  import { describeError } from '../../core/errors';
  import type { FolderSource } from '../../worker/api';
  import { pickDirectory, supportsDirectoryPicker } from './directoryPicker';
  import { pickedFolderFromFiles } from './pickedFolder';

  interface Props {
    label: string;
    /** Test id of the button; the inline error's is `${testId}-error`. */
    testId: string;
    /** Test id of the file input; `${testId}-input` when absent. */
    inputTestId?: string;
    /** Classes of the button. */
    class?: string;
    disabled?: boolean;
    onPick: (source: FolderSource) => void;
    /** A file selection that holds no folder; ignored when absent. */
    onEmpty?: () => void;
    /** Receives why the folder could not be picked; when absent the reason shows below the button until the next attempt. */
    onFailure?: (reason: string) => void;
  }

  const {
    label,
    testId,
    inputTestId,
    class: buttonClass,
    disabled,
    onPick,
    onEmpty,
    onFailure,
  }: Props = $props();

  const inputId = $derived(inputTestId ?? `${testId}-input`);

  let button: HTMLButtonElement;
  let input: HTMLInputElement;
  let failure = $state<string>();

  /** Opens the directory picker, or the file input where there is none; call it during a user gesture. */
  export function choose(): void {
    failure = undefined;
    if (!supportsDirectoryPicker()) {
      input.click();
      return;
    }
    void pickDirectoryHandle();
  }

  export function focus(): void {
    button.focus();
  }

  async function pickDirectoryHandle(): Promise<void> {
    try {
      const showPicker = window.showDirectoryPicker?.bind(window);
      if (!showPicker) throw new Error('This browser has no folder picker.');
      const handle = await pickDirectory(showPicker);
      if (handle) onPick({ kind: 'handle', handle });
    } catch (error) {
      const reason = describeError(error);
      if (onFailure) onFailure(reason);
      else failure = reason;
    }
  }

  function chosen(): void {
    const folder = pickedFolderFromFiles(input.files ?? []);
    // Clearing lets the user pick the same folder again.
    input.value = '';
    if (folder) onPick({ kind: 'files', ...folder });
    else onEmpty?.();
  }
</script>

<button
  type="button"
  class={buttonClass}
  data-testid={testId}
  {disabled}
  bind:this={button}
  onclick={choose}
>
  {label}
</button>
<input
  type="file"
  webkitdirectory
  data-testid={inputId}
  tabindex="-1"
  aria-hidden="true"
  class="visually-hidden"
  {disabled}
  bind:this={input}
  onchange={chosen}
/>
{#if failure !== undefined}
  <p data-testid="{testId}-error" role="alert">
    Exhumail could not open the folder: {failure}
  </p>
{/if}
