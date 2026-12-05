import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { elementAt } from '../../../../src/core/indexedAccess.ts';
import {
  deleteArchive,
  listArchives,
  saveArchive,
  type ArchiveRecord,
} from '../../../../src/ui/rememberedArchives/archiveStore.ts';

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase('exhumail');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('delete failed'));
  });
}

function record(id: string, lastOpenedAt: number): ArchiveRecord {
  return { id, rootName: id, lastOpenedAt };
}

describe('archive store', () => {
  beforeEach(deleteDatabase);

  it('lists nothing before anything was saved', async () => {
    expect(await listArchives()).toEqual([]);
  });

  it('lists saved archives newest first', async () => {
    await saveArchive(record('old', 1));
    await saveArchive(record('newest', 3));
    await saveArchive(record('middle', 2));
    expect((await listArchives()).map((r) => r.id)).toEqual([
      'newest',
      'middle',
      'old',
    ]);
  });

  it('replaces the record when saving an existing id', async () => {
    await saveArchive(record('mail', 1));
    await saveArchive({ id: 'mail', rootName: 'Mail', lastOpenedAt: 2 });
    expect(await listArchives()).toEqual([
      { id: 'mail', rootName: 'Mail', lastOpenedAt: 2 },
    ]);
  });

  it('keeps a storable handle', async () => {
    const handle = { kind: 'directory', name: 'mail' };
    const saved = {
      ...record('mail', 1),
      handle: handle as unknown as FileSystemDirectoryHandle,
    };
    await saveArchive(saved);
    expect(await listArchives()).toEqual([saved]);
  });

  it('keeps the fingerprint', async () => {
    const saved = {
      ...record('mail', 1),
      fingerprint: [{ path: 'Inbox', size: 1 }],
    };
    await saveArchive(saved);
    expect(await listArchives()).toEqual([saved]);
  });

  it("keeps the record without its handle when the handle can't be stored", async () => {
    const fingerprint = [{ path: 'Inbox', size: 1 }];
    await saveArchive({
      ...record('mail', 1),
      handle: (() => {}) as unknown as FileSystemDirectoryHandle,
      fingerprint,
    });
    const stored = elementAt(await listArchives(), 0);
    expect(stored).toEqual({ ...record('mail', 1), fingerprint });
    expect('handle' in stored).toBe(false);
  });

  it('deletes one archive and keeps the others', async () => {
    await saveArchive(record('a', 1));
    await saveArchive(record('b', 2));

    await deleteArchive('a');

    expect((await listArchives()).map(({ id }) => id)).toEqual(['b']);
  });

  it('deletes an unknown archive without an error', async () => {
    await saveArchive(record('a', 1));

    await expect(deleteArchive('x')).resolves.toBeUndefined();

    expect((await listArchives()).map(({ id }) => id)).toEqual(['a']);
  });
});
