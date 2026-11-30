<script lang="ts">
  interface Props {
    storageMode: string;
    scanSummary: string;
  }

  const { storageMode, scanSummary }: Props = $props();
</script>

<footer data-testid="status-bar">
  <span data-testid="storage-mode">{storageMode}</span>
  <span data-testid="scan-summary">{scanSummary}</span>
</footer>

<style>
  footer {
    display: flex;
    gap: 1rem;
    justify-content: flex-end;
    padding: 0.25rem 1rem;
    font-size: 0.8rem;
    color: var(--muted);
  }
</style>
