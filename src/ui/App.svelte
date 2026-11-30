<script lang="ts">
  import type { AppSelfTestReport } from '../worker/api';
  import { createWorkerClient } from './workerClient';

  const selfTest: Promise<AppSelfTestReport> = createWorkerClient().selfTest();

  const okLabel = (passed: boolean) => (passed ? 'ok' : 'failed');
</script>

<h1>Exhumail</h1>

{#await selfTest}
  <p>Loading</p>
{:then report}
  <dl>
    <dt>Storage</dt>
    <dd data-testid="storage">{report.storage}</dd>
    {#if report.fallbackReason}
      <dt>Fallback reason</dt>
      <dd data-testid="fallback-reason">{report.fallbackReason}</dd>
    {/if}
    <dt>SQLite</dt>
    <dd data-testid="sqlite-version">{report.fts.sqliteVersion}</dd>
    <dt>FTS5 unicode61</dt>
    <dd data-testid="fts-unicode61">{okLabel(report.fts.unicode61)}</dd>
    <dt>FTS5 trigram</dt>
    <dd data-testid="fts-trigram">{okLabel(report.fts.trigram)}</dd>
    <dt>FTS5 bm25 order</dt>
    <dd data-testid="fts-bm25">{okLabel(report.fts.bm25Ordered)}</dd>
    <dt>FTS5 contentless delete</dt>
    <dd data-testid="fts-contentless-delete">
      {okLabel(report.fts.contentlessDelete)}
    </dd>
  </dl>
{:catch error}
  <p data-testid="selftest-error">
    Self-test failed: {error instanceof Error ? error.message : String(error)}
  </p>
{/await}
