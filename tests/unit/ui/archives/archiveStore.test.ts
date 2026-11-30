import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  listArchives,
  saveArchive,
  type ArchiveRecord,
} from '../../../../src/ui/archives/archiveStore.ts';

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

  it("keeps the record without its handle when the handle can't be stored", async () => {
    await saveArchive({
      ...record('mail', 1),
      handle: (() => {}) as unknown as FileSystemDirectoryHandle,
    });
    const [stored] = await listArchives();
    expect(stored).toEqual(record('mail', 1));
    expect('handle' in stored).toBe(false);
  });
});
