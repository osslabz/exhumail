import 'fake-indexeddb/auto';
import type * as Comlink from 'comlink';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanResult } from '../../../../src/core/archive/model.ts';
import { listArchives } from '../../../../src/ui/archives/archiveStore.ts';
import {
  openFolder,
  reopenFolder,
} from '../../../../src/ui/archives/openFolder.ts';
import type { AppWorkerApi, FolderSource } from '../../../../src/worker/api.ts';
import { counts } from '../../helpers/counts.ts';

const source: FolderSource = { kind: 'files', rootName: 'mail', files: [] };

const scanWith = (mailboxes: number): ScanResult => ({
  rootName: 'mail',
  mailboxes: [],
  tree: { name: 'mail', path: '', mailboxes: [], children: [] },
  counts: counts({ mailboxes }),
  unreadablePaths: [],
  unlistedPaths: [],
});

const workerReturning = (
  scanFolder: AppWorkerApi['scanFolder'],
): Comlink.Remote<AppWorkerApi> =>
  ({ scanFolder }) as unknown as Comlink.Remote<AppWorkerApi>;

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase('exhumail');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('delete failed'));
  });
}

describe('openFolder', () => {
  beforeEach(deleteDatabase);

  it('opens a folder with mailboxes and remembers it', async () => {
    const scan = scanWith(2);

    const outcome = await openFolder(
      workerReturning(() => Promise.resolve(scan)),
      source,
    );

    expect(outcome).toMatchObject({
      kind: 'opened',
      scan,
      archiveId: 'mail',
      record: { id: 'mail', rootName: 'mail' },
    });
    const remembered = await listArchives();
    expect(remembered).toHaveLength(1);
    expect(outcome).toHaveProperty('record', remembered[0]);
  });

  it('keeps one record when the same folder is opened again', async () => {
    const worker = workerReturning(() => Promise.resolve(scanWith(2)));

    await openFolder(worker, source);
    await openFolder(worker, source);

    expect(await listArchives()).toHaveLength(1);
  });

  it('keeps the stored handle when the same folder is dropped later', async () => {
    // Cloneable, so fake-indexeddb stores it like a real handle.
    const handle = {
      kind: 'directory',
      name: 'mail',
    } as unknown as FileSystemDirectoryHandle;
    const worker = workerReturning(() => Promise.resolve(scanWith(2)));
    await openFolder(worker, { kind: 'handle', handle });

    const outcome = await openFolder(worker, source);

    const [record] = await listArchives();
    expect(record?.handle).toBeDefined();
    expect(outcome).toMatchObject({ record: { id: 'mail' } });
    expect(outcome).toHaveProperty('record.handle', record?.handle);
  });

  it('gives a folder with a different name but the same slug its own id', async () => {
    const worker = workerReturning(() => Promise.resolve(scanWith(2)));
    await openFolder(worker, source);

    const scanFolder = vi.fn<AppWorkerApi['scanFolder']>(() =>
      Promise.resolve({ ...scanWith(2), rootName: 'Mail' }),
    );
    const outcome = await openFolder(workerReturning(scanFolder), {
      ...source,
      rootName: 'Mail',
    });

    expect((await listArchives()).map((r) => r.id).sort()).toEqual([
      'mail',
      'mail-2',
    ]);
    expect(scanFolder.mock.calls[0]?.[1]).toBe('mail-2');
    expect(outcome).toMatchObject({ archiveId: 'mail-2' });
  });

  it('does not remember a folder it could not compare with the stored one', async () => {
    const stored = {
      kind: 'directory',
      name: 'mail',
    } as unknown as FileSystemDirectoryHandle;
    const worker = workerReturning(() => Promise.resolve(scanWith(2)));
    await openFolder(worker, { kind: 'handle', handle: stored });
    const [before] = await listArchives();
    const unverifiable = {
      kind: 'directory',
      name: 'mail',
      isSameEntry: () => Promise.reject(new Error('gone')),
    } as unknown as FileSystemDirectoryHandle;

    const outcome = await openFolder(worker, {
      kind: 'handle',
      handle: unverifiable,
    });

    expect(await listArchives()).toEqual([before]);
    expect(outcome).toEqual({
      kind: 'opened',
      scan: scanWith(2),
      archiveId: 'mail-2',
    });
  });

  it('scans the folder under the archive id it reports', async () => {
    const scanFolder = vi.fn<AppWorkerApi['scanFolder']>(() =>
      Promise.resolve(scanWith(2)),
    );

    const outcome = await openFolder(workerReturning(scanFolder), source);

    expect(scanFolder).toHaveBeenCalledExactlyOnceWith(source, 'mail');
    expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'mail' });
  });

  it('binds every picked folder to its own archive id', async () => {
    const scanned: string[] = [];
    const worker = workerReturning((_, archiveId) => {
      scanned.push(archiveId);
      return Promise.resolve(scanWith(2));
    });
    const folderB: FolderSource = { ...source, rootName: 'Archive B' };
    const folderA: FolderSource = { ...source, rootName: 'Archive A' };

    const first = await openFolder(worker, folderB);
    const second = await openFolder(worker, folderA);

    expect(scanned).toEqual(['archive-b', 'archive-a']);
    expect(first).toMatchObject({ archiveId: 'archive-b' });
    expect(second).toMatchObject({ archiveId: 'archive-a' });
  });

  describe('reopening the folder of an archive', () => {
    const archiveSource: FolderSource = {
      ...source,
      rootName: 'Archive A',
    };

    // Cloneable, so fake-indexeddb stores it like a real handle; the method stays out of the clone.
    const handleNamed = (name: string, sameEntry: boolean) => {
      const handle = { kind: 'directory', name };
      Object.defineProperty(handle, 'isSameEntry', {
        value: () => Promise.resolve(sameEntry),
      });
      return handle as unknown as FileSystemDirectoryHandle;
    };

    async function rememberArchiveA() {
      const scanFolder = vi.fn<AppWorkerApi['scanFolder']>((folder) =>
        Promise.resolve({
          ...scanWith(2),
          rootName: folder.kind === 'handle' ? folder.handle.name : 'Archive A',
        }),
      );
      const worker = workerReturning(scanFolder);
      await openFolder(worker, archiveSource);
      scanFolder.mockClear();
      return { worker, scanFolder };
    }

    it('binds a folder with the same name without asking', async () => {
      const { worker, scanFolder } = await rememberArchiveA();
      const confirm = vi.fn(() => Promise.resolve(false));

      const outcome = await reopenFolder(
        worker,
        archiveSource,
        'archive-a',
        confirm,
      );

      expect(confirm).not.toHaveBeenCalled();
      expect(scanFolder).toHaveBeenCalledExactlyOnceWith(
        archiveSource,
        'archive-a',
      );
      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'archive-a' });
      expect(
        (await listArchives()).map(({ id, rootName }) => ({ id, rootName })),
      ).toEqual([{ id: 'archive-a', rootName: 'Archive A' }]);
    });

    it('binds the stored folder under another name without asking', async () => {
      const worker = workerReturning((folder) =>
        Promise.resolve({
          ...scanWith(2),
          rootName: folder.kind === 'handle' ? folder.handle.name : 'Archive A',
        }),
      );
      await openFolder(worker, {
        kind: 'handle',
        handle: handleNamed('Archive A', true),
      });
      const confirm = vi.fn(() => Promise.resolve(false));
      const renamed = handleNamed('Renamed', true);

      const outcome = await reopenFolder(
        worker,
        { kind: 'handle', handle: renamed },
        'archive-a',
        confirm,
      );

      expect(confirm).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'archive-a' });
      const records = await listArchives();
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({
        id: 'archive-a',
        rootName: 'Archive A',
      });
      expect(records[0]?.handle).toMatchObject({ name: 'Renamed' });
    });

    it('asks before binding a different folder', async () => {
      const { worker, scanFolder } = await rememberArchiveA();
      const confirm = vi.fn(() => Promise.resolve(true));
      const other: FolderSource = { ...source, rootName: 'Something else' };

      await reopenFolder(worker, other, 'archive-a', confirm);

      expect(confirm).toHaveBeenCalledOnce();
      expect(scanFolder).toHaveBeenCalledExactlyOnceWith(other, 'archive-a');
    });

    it('changes nothing when the user declines', async () => {
      const { worker, scanFolder } = await rememberArchiveA();
      const before = await listArchives();

      const outcome = await reopenFolder(
        worker,
        { kind: 'handle', handle: handleNamed('Other', false) },
        'archive-a',
        () => Promise.resolve(false),
      );

      expect(outcome).toEqual({ kind: 'declined' });
      expect(scanFolder).not.toHaveBeenCalled();
      expect(await listArchives()).toEqual(before);
    });

    it('binds an accepted folder, stores its handle and keeps the display name', async () => {
      const { worker } = await rememberArchiveA();

      const outcome = await reopenFolder(
        worker,
        { kind: 'handle', handle: handleNamed('Other', false) },
        'archive-a',
        () => Promise.resolve(true),
      );

      expect(outcome).toMatchObject({
        kind: 'opened',
        archiveId: 'archive-a',
        record: { id: 'archive-a', rootName: 'Archive A' },
      });
      const records = await listArchives();
      expect(records).toHaveLength(1);
      expect(records[0]).toMatchObject({
        id: 'archive-a',
        rootName: 'Archive A',
      });
      expect(records[0]?.handle).toMatchObject({ name: 'Other' });
    });
  });

  it('reports no archive for a folder without mailboxes', async () => {
    const scan = scanWith(0);

    const outcome = await openFolder(
      workerReturning(() => Promise.resolve(scan)),
      source,
    );

    expect(outcome).toEqual({ kind: 'no-archive', scan });
    expect(await listArchives()).toEqual([]);
  });

  it('reports a rejected scan as unreadable, named after the source', async () => {
    const outcome = await openFolder(
      workerReturning(() =>
        Promise.reject(new DOMException('denied', 'NotAllowedError')),
      ),
      source,
    );

    expect(outcome).toEqual({
      kind: 'unreadable',
      rootName: 'mail',
      reason: 'NotAllowedError: denied',
    });
  });

  it('names a handle source by the handle', async () => {
    const handle = { name: 'picked' } as FileSystemDirectoryHandle;

    const outcome = await openFolder(
      workerReturning(() => Promise.reject(new Error('gone'))),
      { kind: 'handle', handle },
    );

    expect(outcome).toMatchObject({ kind: 'unreadable', rootName: 'picked' });
  });

  describe('with a failing IndexedDB', () => {
    const working = globalThis.indexedDB;

    beforeEach(() => {
      globalThis.indexedDB = {
        open: () => {
          throw new DOMException('storage disabled', 'SecurityError');
        },
      } as unknown as IDBFactory;
    });

    afterEach(() => {
      globalThis.indexedDB = working;
    });

    it('returns an archive id when remembering fails', async () => {
      const scan = scanWith(2);

      const outcome = await openFolder(
        workerReturning(() => Promise.resolve(scan)),
        source,
      );

      expect(outcome).toEqual({ kind: 'opened', scan, archiveId: 'mail' });
    });
  });
});
