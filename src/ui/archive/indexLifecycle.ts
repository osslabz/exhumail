import * as Comlink from 'comlink';
import { describeError } from '../../core/errors';
import type { IndexProgress } from '../../core/index/types';
import type { AppWorkerApi } from '../../worker/api';
import { throttle } from '../timing';
import type { IndexState, IndexView } from './indexState';

export type { IndexView } from './indexState';

export type IndexLifecycleWorker = Pick<
  AppWorkerApi,
  'openIndex' | 'startIndex' | 'cancelIndex' | 'getIndexReport'
>;

export interface IndexLifecycleOptions {
  archiveId: string;
  /** Opens the index only if an earlier session left one. */
  existingOnly?: boolean;
  indexInMemoryConfirmed(): boolean;
  progressIntervalMs: number;
  onChange(view: IndexView): void;
}

export class IndexLifecycle {
  private view: IndexView = { state: { kind: 'idle' } };
  private disposed = false;

  constructor(
    private readonly worker: IndexLifecycleWorker,
    private readonly options: IndexLifecycleOptions,
  ) {}

  /** True when the index is open and ready to be filled. */
  async open(): Promise<boolean> {
    try {
      const outcome = await this.worker.openIndex(this.options.archiveId, {
        existingOnly: this.options.existingOnly ?? false,
      });
      if (outcome.kind !== 'opened') {
        this.update({ state: { kind: outcome.kind } });
        return false;
      }
      await this.loadReport();
      return true;
    } catch (error) {
      this.fail('open-failed', error);
      return false;
    }
  }

  async run(): Promise<void> {
    if (this.view.state.kind === 'running') return;
    this.update({ state: { kind: 'running' }, progress: undefined });
    const onProgress = throttle(
      (progress: IndexProgress) => this.update({ progress }),
      this.options.progressIntervalMs,
    );
    try {
      const outcome = await this.worker.startIndex(
        { indexInMemoryConfirmed: this.options.indexInMemoryConfirmed() },
        Comlink.proxy(onProgress),
      );
      switch (outcome.kind) {
        case 'finished':
          await this.finishWith({
            kind:
              outcome.summary.status === 'cancelled' ? 'cancelled' : 'complete',
          });
          break;
        case 'write-failed':
          await this.finishWith({
            kind: 'write-failed',
            reason: outcome.reason,
          });
          break;
        case 'needs-memory-confirmation':
          this.update({ state: { kind: 'needs-memory-confirmation' } });
          break;
        case 'already-running':
          break;
      }
    } catch (error) {
      this.fail('failed', error);
    } finally {
      onProgress.cancel();
    }
  }

  cancel(): void {
    // The run's own rejection reports a stopped worker.
    this.worker.cancelIndex().catch(() => undefined);
  }

  /** Nothing changes after this, so a run that winds down on Close cannot flash an error. */
  dispose(): void {
    this.disposed = true;
  }

  // The state follows the report, so the details are never older than the status.
  private async finishWith(state: IndexState): Promise<void> {
    await this.loadReport();
    this.update({ state });
  }

  private async loadReport(): Promise<void> {
    if (this.disposed) return;
    try {
      this.update({
        report: await this.worker.getIndexReport(this.options.archiveId),
        reportError: undefined,
      });
    } catch (error) {
      this.update({ reportError: describeError(error) });
    }
  }

  private fail(kind: 'open-failed' | 'failed', error: unknown): void {
    this.update({ state: { kind, reason: describeError(error) } });
  }

  private update(change: Partial<IndexView>): void {
    if (this.disposed) return;
    this.view = { ...this.view, ...change };
    this.options.onChange(this.view);
  }
}
