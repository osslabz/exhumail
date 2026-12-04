import type * as Comlink from 'comlink';
import type { IndexProgress } from '../core/index/types';

export type PageProgress = Comlink.Remote<(progress: IndexProgress) => void>;

/** Hands run progress to the page; a report the page cannot take never fails the run. */
export function relayProgress(
  page: PageProgress,
): (progress: IndexProgress) => void {
  return (progress) => {
    // The UI may be gone mid-run, so a failed progress call must not fail the index.
    try {
      page(progress).catch(() => undefined);
    } catch {
      // A released proxy throws before it returns a promise.
    }
  };
}
