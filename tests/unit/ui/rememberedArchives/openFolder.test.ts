import 'fake-indexeddb/auto';
import type * as Comlink from 'comlink';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanResult } from '../../../../src/core/archive/model.ts';
import { scanFingerprint } from '../../../../src/core/archive/scanFingerprint.ts';
import {
  listArchives,
  saveArchive,
} from '../../../../src/ui/rememberedArchives/archiveStore.ts';
import {
  openFolder,
  reopenFolder,
} from '../../../../src/ui/rememberedArchives/openFolder.ts';
import type { AppWorkerApi, FolderSource } from '../../../../src/worker/api.ts';
import { detectedMailbox, scanOf, scanWith } from '../../helpers/scans.ts';

const source: FolderSource = { kind: 'files', rootName: 'mail', files: [] };

const workerReturning = (
  scanFolder: AppWorkerApi['scanFolder'],
  assignScan = vi.fn<AppWorkerApi['assignScan']>(() => Promise.resolve()),
): Comlink.Remote<AppWorkerApi> =>
  ({ scanFolder, assignScan }) as unknown as Comlink.Remote<AppWorkerApi>;

// Cloneable, so fake-indexeddb stores it like a real handle; the method stays out of the clone.
const handleNamed = (
  name: string,
  sameEntry: boolean | ((other: FileSystemHandle) => Promise<boolean>),
) => {
  const handle = { kind: 'directory', name };
  Object.defineProperty(handle, 'isSameEntry', {
    value:
      typeof sameEntry === 'function'
        ? sameEntry
        : () => Promise.resolve(sameEntry),
  });
  return handle as unknown as FileSystemDirectoryHandle;
};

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

  it('keeps one record when a folder with the same name and mailboxes is opened again', async () => {
    const worker = workerReturning(() => Promise.resolve(scanWith(2)));
    const confirmSameName = vi.fn(() => Promise.resolve(false));

    await openFolder(worker, source, { confirmSameName });
    await openFolder(worker, source, { confirmSameName });

    expect(await listArchives()).toHaveLength(1);
    expect(confirmSameName).not.toHaveBeenCalled();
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

  describe('a folder with a remembered name', () => {
    const A = scanOf([
      detectedMailbox('Inbox', 100),
      detectedMailbox('Sent', 50),
    ]);
    const archive = scanOf([detectedMailbox('Archive', 70)]);

    /** Remembers `source` with the mailboxes of `A`; every later scan finds `next`. */
    async function rememberA(next: ScanResult) {
      const scanFolder = vi
        .fn<AppWorkerApi['scanFolder']>(() => Promise.resolve(next))
        .mockResolvedValueOnce(A);
      const assignScan = vi.fn<AppWorkerApi['assignScan']>(() =>
        Promise.resolve(),
      );
      const worker = workerReturning(scanFolder, assignScan);
      await openFolder(worker, source);
      return { worker, assignScan };
    }

    it('keeps both when the user declines', async () => {
      const scanFolder = vi
        .fn<AppWorkerApi['scanFolder']>()
        .mockResolvedValueOnce(A)
        .mockResolvedValueOnce(archive);
      const assignScan = vi.fn<AppWorkerApi['assignScan']>(() =>
        Promise.resolve(),
      );
      const worker = workerReturning(scanFolder, assignScan);
      await openFolder(worker, source);

      const outcome = await openFolder(worker, source, {
        confirmSameName: () => Promise.resolve(false),
      });

      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'mail-2' });
      expect(scanFolder.mock.calls[1]?.[1]).toBe('mail');
      expect(assignScan).toHaveBeenCalledExactlyOnceWith('mail-2');
      const records = await listArchives();
      expect(records.map(({ id }) => id).sort()).toEqual(['mail', 'mail-2']);
      expect(records.find(({ id }) => id === 'mail')?.fingerprint).toEqual(
        scanFingerprint(A.mailboxes),
      );
    });

    it('opens a folder that gained mail and mailboxes as the same archive without asking', async () => {
      const grown = scanOf([
        detectedMailbox('Inbox', 120),
        detectedMailbox('Sent', 50),
        detectedMailbox('Projects', 10),
      ]);
      const { worker } = await rememberA(grown);
      const confirmSameName = vi.fn(() => Promise.resolve(false));

      const outcome = await openFolder(worker, source, { confirmSameName });

      expect(confirmSameName).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'mail' });
      const records = await listArchives();
      expect(records).toHaveLength(1);
      expect(records[0]?.fingerprint).toEqual(scanFingerprint(grown.mailboxes));
    });

    it('asks before updating an archive whose mailboxes shrank', async () => {
      const shrunk = scanOf([
        detectedMailbox('Inbox', 90),
        detectedMailbox('Sent', 50),
      ]);
      const { worker, assignScan } = await rememberA(shrunk);
      const confirmSameName = vi.fn(() => Promise.resolve(true));

      const outcome = await openFolder(worker, source, { confirmSameName });

      expect(confirmSameName).toHaveBeenCalledExactlyOnceWith('mail');
      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'mail' });
      expect(assignScan).not.toHaveBeenCalled();
      const records = await listArchives();
      expect(records).toHaveLength(1);
      expect(records[0]?.fingerprint).toEqual(
        scanFingerprint(shrunk.mailboxes),
      );
    });

    it('forgets the stored handle when an archive is updated from picked files', async () => {
      const scanFolder = vi
        .fn<AppWorkerApi['scanFolder']>()
        .mockResolvedValueOnce(A)
        .mockResolvedValueOnce(archive);
      const worker = workerReturning(scanFolder);
      await openFolder(worker, {
        kind: 'handle',
        handle: handleNamed('mail', true),
      });

      const outcome = await openFolder(worker, source, {
        confirmSameName: () => Promise.resolve(true),
      });

      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'mail' });
      const records = await listArchives();
      expect(records).toHaveLength(1);
      expect(records[0]).not.toHaveProperty('handle');
    });

    it('keeps only the scanned mailboxes after an update', async () => {
      const changed = {
        ...scanOf([detectedMailbox('Inbox', 90)]),
        unreadablePaths: ['Sent'],
      };
      const { worker } = await rememberA(changed);

      await openFolder(worker, source, {
        confirmSameName: () => Promise.resolve(true),
      });

      const records = await listArchives();
      expect(records).toHaveLength(1);
      expect(records[0]?.fingerprint).toEqual(
        scanFingerprint(changed.mailboxes),
      );
    });

    it('asks once after a mailbox shrank, then not again after the update', async () => {
      const { worker } = await rememberA(
        scanOf([detectedMailbox('Inbox', 90), detectedMailbox('Sent', 50)]),
      );
      const confirmSameName = vi.fn(() => Promise.resolve(true));

      await openFolder(worker, source, { confirmSameName });
      const outcome = await openFolder(worker, source, { confirmSameName });

      expect(confirmSameName).toHaveBeenCalledOnce();
      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'mail' });
    });

    it('asks before updating an archive that lost a mailbox', async () => {
      const { worker } = await rememberA(
        scanOf([detectedMailbox('Inbox', 100)]),
      );
      const confirmSameName = vi.fn(() => Promise.resolve(true));

      await openFolder(worker, source, { confirmSameName });

      expect(confirmSameName).toHaveBeenCalledExactlyOnceWith('mail');
    });

    it('opens the same folder with a mailbox it cannot read as the same archive without asking', async () => {
      const { worker, assignScan } = await rememberA({
        ...scanOf([detectedMailbox('Inbox', 100)]),
        unreadablePaths: ['Sent'],
      });
      const confirmSameName = vi.fn(() => Promise.resolve(false));

      const outcome = await openFolder(worker, source, { confirmSameName });

      expect(confirmSameName).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'mail' });
      expect(assignScan).not.toHaveBeenCalled();
      const records = await listArchives();
      expect(records).toHaveLength(1);
      expect(records[0]?.fingerprint).toEqual(scanFingerprint(A.mailboxes));
    });

    it('asks about a remembered archive with an empty fingerprint', async () => {
      await saveArchive({
        id: 'mail',
        rootName: 'mail',
        fingerprint: [],
        lastOpenedAt: 1,
      });
      const confirmSameName = vi.fn(() => Promise.resolve(false));

      const outcome = await openFolder(
        workerReturning(() => Promise.resolve(A)),
        source,
        { confirmSameName },
      );

      expect(confirmSameName).toHaveBeenCalledExactlyOnceWith('mail');
      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'mail-2' });
    });

    it('keeps both without asking when nobody can be asked', async () => {
      const { worker } = await rememberA(archive);

      const outcome = await openFolder(worker, source);

      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'mail-2' });
    });

    it('matches the same-named archive whose mailboxes match', async () => {
      await saveArchive({
        id: 'mail',
        rootName: 'mail',
        fingerprint: scanFingerprint(A.mailboxes),
        lastOpenedAt: 1,
      });
      await saveArchive({
        id: 'mail-2',
        rootName: 'mail',
        fingerprint: scanFingerprint(archive.mailboxes),
        lastOpenedAt: 2,
      });
      const scanFolder = vi.fn<AppWorkerApi['scanFolder']>(() =>
        Promise.resolve(A),
      );
      const assignScan = vi.fn<AppWorkerApi['assignScan']>(() =>
        Promise.resolve(),
      );
      const confirmSameName = vi.fn(() => Promise.resolve(false));

      const outcome = await openFolder(
        workerReturning(scanFolder, assignScan),
        source,
        { confirmSameName },
      );

      expect(confirmSameName).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'mail' });
      expect(scanFolder).toHaveBeenCalledExactlyOnceWith(source, 'mail-2');
      expect(assignScan).toHaveBeenCalledExactlyOnceWith('mail');
    });

    it('finds a same-named archive past a removed one', async () => {
      await saveArchive({
        id: 'mail-2',
        rootName: 'mail',
        fingerprint: scanFingerprint(A.mailboxes),
        lastOpenedAt: 1,
      });
      const scanFolder = vi.fn<AppWorkerApi['scanFolder']>(() =>
        Promise.resolve(A),
      );
      const assignScan = vi.fn<AppWorkerApi['assignScan']>(() =>
        Promise.resolve(),
      );

      const outcome = await openFolder(
        workerReturning(scanFolder, assignScan),
        source,
      );

      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'mail-2' });
      expect(scanFolder).toHaveBeenCalledExactlyOnceWith(source, 'mail-2');
      expect(assignScan).not.toHaveBeenCalled();
      expect(await listArchives()).toHaveLength(1);
    });

    it('treats a remembered archive without a fingerprint as matching and stores one', async () => {
      await saveArchive({ id: 'mail', rootName: 'mail', lastOpenedAt: 1 });
      const other = scanOf([detectedMailbox('Other', 1)]);
      const confirmSameName = vi.fn(() => Promise.resolve(false));

      const outcome = await openFolder(
        workerReturning(() => Promise.resolve(other)),
        source,
        { confirmSameName },
      );

      expect(confirmSameName).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'mail' });
      const records = await listArchives();
      expect(records).toHaveLength(1);
      expect(records[0]?.fingerprint).toEqual(scanFingerprint(other.mailboxes));
    });

    it('gives a same-named folder with another handle its own id without asking', async () => {
      const scanFolder = vi
        .fn<AppWorkerApi['scanFolder']>()
        .mockResolvedValueOnce(A)
        .mockResolvedValueOnce(archive);
      const worker = workerReturning(scanFolder);
      await openFolder(worker, {
        kind: 'handle',
        handle: handleNamed('mail', true),
      });
      const confirmSameName = vi.fn(() => Promise.resolve(true));

      const outcome = await openFolder(
        worker,
        { kind: 'handle', handle: handleNamed('mail', false) },
        { confirmSameName },
      );

      expect(confirmSameName).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'mail-2' });
    });

    it("finds a folder bound to another name by its handle and keeps the archive's name", async () => {
      await saveArchive({
        id: 'reader-cases',
        rootName: 'reader-cases',
        handle: {
          kind: 'directory',
          name: 'thebat-mail',
        } as unknown as FileSystemDirectoryHandle,
        lastOpenedAt: 1,
      });
      const scanFolder = vi.fn<AppWorkerApi['scanFolder']>(() =>
        Promise.resolve(scanWith(2, 'thebat-mail')),
      );
      const bound: FolderSource = {
        kind: 'handle',
        handle: handleNamed('thebat-mail', true),
      };

      const outcome = await openFolder(workerReturning(scanFolder), bound);

      expect(scanFolder).toHaveBeenCalledExactlyOnceWith(bound, 'reader-cases');
      expect(outcome).toMatchObject({
        kind: 'opened',
        archiveId: 'reader-cases',
      });
      const records = await listArchives();
      expect(records).toHaveLength(1);
      expect(records[0]?.rootName).toBe('reader-cases');
    });

    it('remembers a folder found by its handle past one it could not compare', async () => {
      await saveArchive({
        id: 'mail',
        rootName: 'mail',
        handle: handleNamed('unreachable', false),
        lastOpenedAt: 2,
      });
      await saveArchive({
        id: 'mail-2',
        rootName: 'mail',
        handle: handleNamed('mail', true),
        lastOpenedAt: 1,
      });
      const picked = handleNamed('mail', (other) =>
        other.name === 'mail'
          ? Promise.resolve(true)
          : Promise.reject(new Error('gone')),
      );
      const scanFolder = vi.fn<AppWorkerApi['scanFolder']>(() =>
        Promise.resolve(A),
      );

      const outcome = await openFolder(workerReturning(scanFolder), {
        kind: 'handle',
        handle: picked,
      });

      expect(scanFolder.mock.calls[0]?.[1]).toBe('mail-2');
      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'mail-2' });
      const saved = (await listArchives()).find(({ id }) => id === 'mail-2');
      expect(saved?.lastOpenedAt).toBeGreaterThan(1);
      expect(saved?.fingerprint).toEqual(scanFingerprint(A.mailboxes));
    });
  });

  describe('reopening the folder of an archive', () => {
    const archiveSource: FolderSource = {
      ...source,
      rootName: 'Archive A',
    };

    async function rememberArchiveA(folder: FolderSource = archiveSource) {
      const scanFolder = vi.fn<AppWorkerApi['scanFolder']>((folder) =>
        Promise.resolve({
          ...scanWith(2),
          rootName: folder.kind === 'handle' ? folder.handle.name : 'Archive A',
        }),
      );
      const worker = workerReturning(scanFolder);
      await openFolder(worker, folder);
      scanFolder.mockClear();
      return { worker, scanFolder };
    }

    it('binds a folder with the same name without asking', async () => {
      const { worker, scanFolder } = await rememberArchiveA();
      const confirm = vi.fn(() => Promise.resolve(false));

      const outcome = await reopenFolder(worker, archiveSource, {
        archiveId: 'archive-a',
        confirmDifferent: confirm,
      });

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
      const scanFolder = vi.fn<AppWorkerApi['scanFolder']>((folder) =>
        Promise.resolve({
          ...scanWith(2),
          rootName: folder.kind === 'handle' ? folder.handle.name : 'Archive A',
        }),
      );
      const worker = workerReturning(scanFolder);
      await openFolder(worker, {
        kind: 'handle',
        handle: handleNamed('Archive A', true),
      });
      scanFolder.mockResolvedValueOnce({
        ...scanOf([detectedMailbox('box-9', 5)], 'Renamed'),
        unreadablePaths: ['box-1'],
      });
      const confirm = vi.fn(() => Promise.resolve(false));
      const renamed = handleNamed('Renamed', true);

      const outcome = await reopenFolder(
        worker,
        { kind: 'handle', handle: renamed },
        { archiveId: 'archive-a', confirmDifferent: confirm },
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
      expect(records[0]?.fingerprint).toEqual(
        scanFingerprint([
          detectedMailbox('box-1', 100),
          detectedMailbox('box-9', 5),
        ]),
      );
    });

    it('asks before binding a different folder', async () => {
      const { worker, scanFolder } = await rememberArchiveA();
      const confirm = vi.fn(() => Promise.resolve(true));
      const other: FolderSource = { ...source, rootName: 'Something else' };

      await reopenFolder(worker, other, {
        archiveId: 'archive-a',
        confirmDifferent: confirm,
      });

      expect(confirm).toHaveBeenCalledExactlyOnceWith({ kind: 'other-folder' });
      expect(scanFolder).toHaveBeenCalledExactlyOnceWith(other, 'archive-a');
    });

    it('changes nothing when the user declines', async () => {
      const { worker, scanFolder } = await rememberArchiveA();
      const before = await listArchives();

      const outcome = await reopenFolder(
        worker,
        { kind: 'handle', handle: handleNamed('Other', false) },
        {
          archiveId: 'archive-a',
          confirmDifferent: () => Promise.resolve(false),
        },
      );

      expect(outcome).toEqual({ kind: 'declined', scanned: false });
      expect(scanFolder).not.toHaveBeenCalled();
      expect(await listArchives()).toEqual(before);
    });

    it('binds an accepted folder, stores its handle and keeps the display name', async () => {
      const { worker } = await rememberArchiveA();

      const outcome = await reopenFolder(
        worker,
        { kind: 'handle', handle: handleNamed('Other', false) },
        {
          archiveId: 'archive-a',
          confirmDifferent: () => Promise.resolve(true),
        },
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

    it('stores the fingerprint of the folder it binds', async () => {
      const { worker, scanFolder } = await rememberArchiveA();
      const bound = scanOf([detectedMailbox('Archive', 70)], 'Other');
      scanFolder.mockResolvedValueOnce(bound);

      await reopenFolder(
        worker,
        { kind: 'handle', handle: handleNamed('Other', false) },
        {
          archiveId: 'archive-a',
          confirmDifferent: () => Promise.resolve(true),
        },
      );

      const records = await listArchives();
      expect(records).toHaveLength(1);
      expect(records[0]?.fingerprint).toEqual(scanFingerprint(bound.mailboxes));
    });

    describe.each<[string, boolean | (() => Promise<boolean>)]>([
      ['is another entry', false],
      [
        'cannot be compared',
        () => Promise.reject(new DOMException('gone', 'NotFoundError')),
      ],
    ])('a same-named handle that %s', (_, sameEntry) => {
      async function reopenSameNamedHandle(scan: ScanResult, answer: boolean) {
        const { worker, scanFolder } = await rememberArchiveA({
          kind: 'handle',
          handle: handleNamed('Archive A', true),
        });
        const remembered = await listArchives();
        const steps: string[] = [];
        scanFolder.mockImplementationOnce(() => {
          steps.push('scan');
          return Promise.resolve(scan);
        });
        const confirm = vi.fn(() => {
          steps.push('ask');
          return Promise.resolve(answer);
        });
        // A cloneable mark, so the stored clone tells the picked handle from the remembered one.
        const picked = Object.assign(handleNamed('Archive A', sameEntry), {
          place: 'picked',
        });
        const outcome = await reopenFolder(
          worker,
          { kind: 'handle', handle: picked },
          { archiveId: 'archive-a', confirmDifferent: confirm },
        );
        return { outcome, steps, confirm, remembered };
      }

      it("binds it without a question when it holds the archive's mailboxes", async () => {
        const { outcome, steps } = await reopenSameNamedHandle(
          { ...scanWith(1, 'Archive A'), unreadablePaths: ['box-2'] },
          false,
        );

        expect(steps).toEqual(['scan']);
        expect(outcome).toMatchObject({
          kind: 'opened',
          archiveId: 'archive-a',
        });
        const [record] = await listArchives();
        expect(record?.fingerprint).toEqual(
          scanFingerprint(scanWith(2).mailboxes),
        );
        expect(record?.handle).toMatchObject({ place: 'picked' });
      });

      it('asks after the scan when it holds other mailboxes', async () => {
        const { outcome, steps, confirm, remembered } =
          await reopenSameNamedHandle(
            scanOf([detectedMailbox('box-9', 50)], 'Archive A'),
            false,
          );

        expect(steps).toEqual(['scan', 'ask']);
        expect(confirm).toHaveBeenCalledExactlyOnceWith({
          kind: 'other-mailboxes',
        });
        expect(outcome).toEqual({
          kind: 'declined',
          scanned: true,
          record: remembered[0],
        });
        expect(await listArchives()).toEqual(remembered);
      });
    });

    it("binds the archive's own handle without a question", async () => {
      const { worker, scanFolder } = await rememberArchiveA({
        kind: 'handle',
        handle: handleNamed('Archive A', true),
      });
      scanFolder.mockResolvedValueOnce({
        ...scanOf([detectedMailbox('box-9', 5)], 'Archive A'),
        unreadablePaths: ['box-1'],
      });
      const confirm = vi.fn(() => Promise.resolve(false));

      const outcome = await reopenFolder(
        worker,
        { kind: 'handle', handle: handleNamed('Archive A', true) },
        { archiveId: 'archive-a', confirmDifferent: confirm },
      );

      expect(confirm).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'archive-a' });
      const [record] = await listArchives();
      expect(record?.fingerprint).toEqual(
        scanFingerprint([
          detectedMailbox('box-1', 100),
          detectedMailbox('box-9', 5),
        ]),
      );
    });

    it("binds a same-named picked folder with the archive's mailboxes without a question", async () => {
      const { worker, scanFolder } = await rememberArchiveA();
      scanFolder.mockResolvedValueOnce({
        ...scanOf(
          [detectedMailbox('box-1', 120), detectedMailbox('box-3', 10)],
          'Archive A',
        ),
        unreadablePaths: ['box-2'],
      });
      const confirm = vi.fn(() => Promise.resolve(false));

      const outcome = await reopenFolder(worker, archiveSource, {
        archiveId: 'archive-a',
        confirmDifferent: confirm,
      });

      expect(confirm).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'archive-a' });
      const [record] = await listArchives();
      expect(record?.fingerprint).toEqual(
        scanFingerprint([
          detectedMailbox('box-1', 120),
          detectedMailbox('box-2', 100),
          detectedMailbox('box-3', 10),
        ]),
      );
    });

    describe('a same-named picked folder with other mailboxes', () => {
      const otherMailboxes = {
        ...scanOf([detectedMailbox('box-9', 50)], 'Archive A'),
        unreadablePaths: ['box-2'],
      };

      /** Reopens the archive's name with other mailboxes; `answer` is the user's reply, recorded with the scan in `steps`. */
      async function reopenOtherMailboxes(answer: boolean) {
        const { worker, scanFolder } = await rememberArchiveA();
        const remembered = await listArchives();
        const steps: string[] = [];
        scanFolder.mockImplementationOnce(() => {
          steps.push('scan');
          return Promise.resolve(otherMailboxes);
        });
        const confirm = vi.fn(() => {
          steps.push('ask');
          return Promise.resolve(answer);
        });
        const outcome = await reopenFolder(worker, archiveSource, {
          archiveId: 'archive-a',
          confirmDifferent: confirm,
        });
        return { outcome, steps, confirm, remembered };
      }

      it('asks after the scan and binds it with only its own mailboxes once accepted', async () => {
        const { outcome, steps, confirm } = await reopenOtherMailboxes(true);

        expect(steps).toEqual(['scan', 'ask']);
        expect(confirm).toHaveBeenCalledExactlyOnceWith({
          kind: 'other-mailboxes',
        });
        expect(outcome).toMatchObject({
          kind: 'opened',
          archiveId: 'archive-a',
        });
        const records = await listArchives();
        expect(records).toHaveLength(1);
        expect(records[0]?.fingerprint).toEqual(
          scanFingerprint(otherMailboxes.mailboxes),
        );
      });

      it('declines after the scan and remembers nothing when the user says no', async () => {
        const { outcome, steps, remembered } =
          await reopenOtherMailboxes(false);

        expect(steps).toEqual(['scan', 'ask']);
        expect(outcome).toEqual({
          kind: 'declined',
          scanned: true,
          record: remembered[0],
        });
        expect(await listArchives()).toEqual(remembered);
      });
    });

    it('binds a same-named picked folder when the record has no fingerprint', async () => {
      await saveArchive({
        id: 'archive-a',
        rootName: 'Archive A',
        lastOpenedAt: 1,
      });
      const other = scanOf([detectedMailbox('Other', 1)], 'Archive A');
      const confirm = vi.fn(() => Promise.resolve(false));

      const outcome = await reopenFolder(
        workerReturning(() => Promise.resolve(other)),
        archiveSource,
        { archiveId: 'archive-a', confirmDifferent: confirm },
      );

      expect(confirm).not.toHaveBeenCalled();
      expect(outcome).toMatchObject({ kind: 'opened', archiveId: 'archive-a' });
      const [record] = await listArchives();
      expect(record?.fingerprint).toEqual(scanFingerprint(other.mailboxes));
    });

    describe('the stored handle after a pick of files', () => {
      const rememberWithHandle = () =>
        rememberArchiveA({
          kind: 'handle',
          handle: handleNamed('Archive A', true),
        });

      it('keeps the stored handle when its own folder is picked', async () => {
        const { worker } = await rememberWithHandle();

        await reopenFolder(worker, archiveSource, {
          archiveId: 'archive-a',
          confirmDifferent: () => Promise.resolve(false),
        });

        const [record] = await listArchives();
        expect(record?.handle).toMatchObject({ name: 'Archive A' });
      });

      it('forgets the stored handle when another folder is bound from picked files', async () => {
        const { worker } = await rememberWithHandle();

        await reopenFolder(
          worker,
          { ...source, rootName: 'Other' },
          {
            archiveId: 'archive-a',
            confirmDifferent: () => Promise.resolve(true),
          },
        );

        const [record] = await listArchives();
        expect(record?.id).toBe('archive-a');
        expect(record).not.toHaveProperty('handle');
      });

      it('forgets the stored handle when a same-named folder with other mailboxes is bound from picked files', async () => {
        const { worker, scanFolder } = await rememberWithHandle();
        scanFolder.mockResolvedValueOnce(
          scanOf([detectedMailbox('box-9', 50)], 'Archive A'),
        );
        const confirm = vi.fn(() => Promise.resolve(true));

        await reopenFolder(worker, archiveSource, {
          archiveId: 'archive-a',
          confirmDifferent: confirm,
        });

        expect(confirm).toHaveBeenCalledExactlyOnceWith({
          kind: 'other-mailboxes',
        });
        const [record] = await listArchives();
        expect(record?.id).toBe('archive-a');
        expect(record).not.toHaveProperty('handle');
      });
    });

    describe('with a remembered mailbox it cannot read', () => {
      const unreadableBox2 = {
        ...scanWith(1, 'Archive A'),
        unreadablePaths: ['box-2'],
      };

      it('keeps the remembered mailbox for its own folder', async () => {
        const { worker, scanFolder } = await rememberArchiveA();
        scanFolder.mockResolvedValueOnce(unreadableBox2);

        await reopenFolder(worker, archiveSource, {
          archiveId: 'archive-a',
          confirmDifferent: () => Promise.resolve(false),
        });

        const [record] = await listArchives();
        expect(record?.fingerprint).toEqual(
          scanFingerprint(scanWith(2).mailboxes),
        );
      });

      it('keeps only the scanned mailboxes for an open under its id that is not called its own folder', async () => {
        const { worker, scanFolder } = await rememberArchiveA();
        scanFolder.mockResolvedValueOnce(unreadableBox2);

        await openFolder(worker, archiveSource, { archiveId: 'archive-a' });

        const [record] = await listArchives();
        expect(record?.fingerprint).toEqual(
          scanFingerprint(unreadableBox2.mailboxes),
        );
      });

      it('keeps the remembered mailbox for an open under its id as its own folder', async () => {
        const { worker, scanFolder } = await rememberArchiveA();
        scanFolder.mockResolvedValueOnce(unreadableBox2);

        await openFolder(worker, archiveSource, {
          archiveId: 'archive-a',
          ownFolder: true,
        });

        const [record] = await listArchives();
        expect(record?.fingerprint).toEqual(
          scanFingerprint(scanWith(2).mailboxes),
        );
      });

      it('keeps only the scanned mailboxes for a confirmed other folder', async () => {
        const { worker, scanFolder } = await rememberArchiveA();
        scanFolder.mockResolvedValueOnce(unreadableBox2);

        await reopenFolder(
          worker,
          { kind: 'handle', handle: handleNamed('Other', false) },
          {
            archiveId: 'archive-a',
            confirmDifferent: () => Promise.resolve(true),
          },
        );

        const [record] = await listArchives();
        expect(record?.fingerprint).toEqual(
          scanFingerprint(unreadableBox2.mailboxes),
        );
      });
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
      reason: 'denied',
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

    it('asks before the scan of a reopen and remembers nothing', async () => {
      const scan = scanWith(2);
      const steps: string[] = [];
      const worker = workerReturning(() => {
        steps.push('scan');
        return Promise.resolve(scan);
      });

      const outcome = await reopenFolder(worker, source, {
        archiveId: 'mail',
        confirmDifferent: (mismatch) => {
          steps.push(mismatch.kind);
          return Promise.resolve(true);
        },
      });

      expect(steps).toEqual(['other-folder', 'scan']);
      expect(outcome).toEqual({ kind: 'opened', scan, archiveId: 'mail' });
      globalThis.indexedDB = working;
      expect(await listArchives()).toEqual([]);
    });
  });
});
