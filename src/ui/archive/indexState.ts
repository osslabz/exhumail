import type { IndexReport } from '../../core/index/indexReport';
import type { IndexProgress } from '../../core/index/types';

export type IndexState =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'needs-memory-confirmation' }
  | { kind: 'complete' }
  | { kind: 'cancelled' }
  | { kind: 'locked' }
  | { kind: 'missing' }
  | { kind: 'newer-schema' }
  | { kind: 'write-failed'; reason: string }
  | { kind: 'open-failed'; reason: string }
  | { kind: 'failed'; reason: string };

export interface IndexView {
  state: IndexState;
  progress?: IndexProgress;
  /** The last report that loaded. */
  report?: IndexReport;
  /** Why the report of the latest run could not be loaded. */
  reportError?: string;
}
