import 'fake-indexeddb/auto';
import type * as Comlink from 'comlink';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  listArchives,
  saveArchive,
} from '../../../../src/ui/rememberedArchives/archiveStore.ts';
import { removeArchive } from '../../../../src/ui/rememberedArchives/removeArchive.ts';
import type { AppWorkerApi } from '../../../../src/worker/api.ts';

const workerReturning = (
  removeArchiveIndex: AppWorkerApi['removeArchiveIndex'],
): Comlink.Remote<AppWorkerApi> =>
  ({ removeArchiveIndex }) as unknown as Comlink.Remote<AppWorkerApi>;

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase('exhumail');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('delete failed'));
  });
}

const ids = async () => (await listArchives()).map(({ id }) => id);

describe('removeArchive', () => {
  beforeEach(async () => {
    await deleteDatabase();
    await saveArchive({ id: 'a', rootName: 'a', lastOpenedAt: 1 });
  });

  it('removes the index while the record is still stored', async () => {
    let idsWhenIndexRemoved: string[] = [];

    const outcome = await removeArchive(
      workerReturning(async () => {
        idsWhenIndexRemoved = await ids();
        return { kind: 'removed' };
      }),
      'a',
    );

    expect(idsWhenIndexRemoved).toEqual(['a']);
    expect(outcome).toEqual({ kind: 'removed' });
    expect(await ids()).toEqual([]);
  });

  it('keeps the record when the pool is locked', async () => {
    const outcome = await removeArchive(
      workerReturning(() =>
        Promise.resolve({ kind: 'locked', reason: 'busy' }),
      ),
      'a',
    );

    expect(outcome).toEqual({ kind: 'failed', reason: 'busy' });
    expect(await ids()).toEqual(['a']);
  });

  it('keeps the record when the index cannot be removed', async () => {
    const outcome = await removeArchive(
      workerReturning(() => Promise.reject(new Error('disk'))),
      'a',
    );

    expect(outcome).toEqual({ kind: 'failed', reason: 'Error: disk' });
    expect(await ids()).toEqual(['a']);
  });
});
