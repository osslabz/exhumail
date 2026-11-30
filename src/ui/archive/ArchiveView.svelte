<script lang="ts">
  import type { ScanResult } from '../../core/archive/model';
  import { describeScan } from './describeScan';
  import FolderTree from './FolderTree.svelte';

  interface Props {
    scan: ScanResult;
    onclose: () => void;
  }

  const { scan, onclose }: Props = $props();
</script>

<div class="archive">
  <header>
    <strong data-testid="archive-name">{scan.tree.name}</strong>
    <span data-testid="scan-summary">{describeScan(scan.counts)}</span>
    <button type="button" data-testid="close-archive" onclick={onclose}>
      Close
    </button>
  </header>
  <nav aria-label="Folders"><FolderTree root={scan.tree} /></nav>
  <section data-testid="message-list-placeholder">
    Messages appear here once the archive is indexed.
  </section>
  <section data-testid="reader-placeholder">
    Select a message to read it.
  </section>
</div>

<style>
  .archive {
    display: grid;
    grid-template-columns: minmax(12rem, 1fr) minmax(0, 2fr) minmax(0, 3fr);
    grid-template-rows: auto 1fr;
  }

  header {
    grid-column: 1 / -1;
    display: flex;
    gap: 1rem;
    align-items: center;
    padding: 0.5rem 1rem;
    border-bottom: 1px solid currentcolor;
  }

  header button {
    margin-left: auto;
  }

  nav,
  section {
    padding: 1rem;
    border-right: 1px solid currentcolor;
  }

  nav {
    overflow: auto;
  }
</style>
