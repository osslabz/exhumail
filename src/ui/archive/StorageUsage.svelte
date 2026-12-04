<script lang="ts">
  import { describeStorageEstimate } from './indexText';

  interface Props {
    storage: StorageManager | undefined;
    /** Changes whenever the stored size may have changed. */
    refresh: unknown;
  }

  const { storage, refresh }: Props = $props();

  let text = $state<string>();

  $effect(() => {
    void refresh;
    const manager = storage;
    if (manager === undefined || typeof manager.estimate !== 'function') return;
    let current = true;
    void Promise.all([manager.estimate(), manager.persisted()])
      .then(([{ usage = 0, quota = 0 }, persisted]) => {
        if (current)
          text = describeStorageEstimate({ usage, quota }, persisted);
      })
      // The usage figure is informational, so a browser that refuses it just shows none.
      .catch(() => undefined);
    return () => {
      current = false;
    };
  });
</script>

{#if text}
  <span data-testid="storage-usage">{text}</span>
{/if}
