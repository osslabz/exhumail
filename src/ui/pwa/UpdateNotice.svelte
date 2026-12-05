<script lang="ts">
  import type { PendingUpdate } from './updates';

  let { update }: { update?: PendingUpdate } = $props();

  let reloading = $state(false);

  async function reload() {
    reloading = true;
    try {
      await update?.reload();
    } finally {
      reloading = false;
    }
  }
</script>

<!-- The region exists before the notice does, so screen readers announce it when it fills. -->
<div role="status">
  {#if update}
    <p data-testid="update-available">
      A new version of Exhumail is available.
      <button
        type="button"
        class="compact"
        data-testid="reload-app"
        disabled={reloading}
        onclick={reload}
      >
        Reload
      </button>
    </p>
  {/if}
</div>

<style>
  p {
    margin: 0;
    padding: 0.25rem 1rem;
    font-size: var(--text-xs);
    color: var(--muted);
    border-bottom: 1px solid var(--border);
  }
</style>
