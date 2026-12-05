import type * as Comlink from 'comlink';
import { describeError } from '../../core/errors';
import type { AppWorkerApi } from '../../worker/api';
import { deleteArchive } from './archiveStore';

export type RemoveOutcome =
  { kind: 'removed' } | { kind: 'failed'; reason: string };

/** The index goes first and the record second, so a failure in between leaves a record whose index is gone. */
export async function removeArchive(
  worker: Comlink.Remote<AppWorkerApi>,
  archiveId: string,
): Promise<RemoveOutcome> {
  try {
    const index = await worker.removeArchiveIndex(archiveId);
    if (index.kind === 'locked')
      return { kind: 'failed', reason: index.reason };
    await deleteArchive(archiveId);
    return { kind: 'removed' };
  } catch (error) {
    return { kind: 'failed', reason: describeError(error) };
  }
}
