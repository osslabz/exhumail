import 'fake-indexeddb/auto';
import type * as Comlink from 'comlink';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanResult } from '../../../src/core/archive/model.ts';
import { scanFingerprint } from '../../../src/core/archive/scanFingerprint.ts';
import { describeError, EngineLoadError } from '../../../src/core/errors.ts';
import { elementAt } from '../../../src/core/indexedAccess.ts';
import { AppSession, ENGINE_NOT_LOADED } from '../../../src/ui/appSession.ts';
import {
  listArchives,
  saveArchive,
  type ArchiveRecord,
} from '../../../src/ui/rememberedArchives/archiveStore.ts';
import { describeFolderMismatch } from '../../../src/ui/folderAccess/folderMismatch.ts';
import {
  WORKER_STOPPED,
  WorkerFailedError,
  type WorkerConnection,
} from '../../../src/ui/workerConnection.ts';
import type { AppWorkerApi, FolderSource } from '../../../src/worker/api.ts';
import { counts } from '../helpers/counts.ts';
import { detectedMailbox, scanOf, scanWith } from '../helpers/scans.ts';

type SessionWorker = Pick<
  AppWorkerApi,
  | 'initStorage'
  | 'closeArchive'
  | 'scanFolder'
  | 'assignScan'
  | 'removeArchiveIndex'
>;

const source: FolderSource = { kind: 'files', rootName: 'mail', files: [] };

// Cloneable, so fake-indexeddb stores it like a real handle.
const storedHandle = (name: string) =>
  ({ kind: 'directory', name }) as unknown as FileSystemDirectoryHandle;

const handleAnswering = (
  name: string,
  requestPermission: () => Promise<PermissionState>,
) => {
  const handle = {
    kind: 'directory',
    name,
    requestPermission: vi.fn(requestPermission),
  };
  return {
    handle: handle as unknown as FileSystemDirectoryHandle,
    requestPermission: handle.requestPermission,
  };
};

const fakeWorker = (overrides: Partial<SessionWorker> = {}) => ({
  initStorage: vi.fn<SessionWorker['initStorage']>(
    overrides.initStorage ?? (() => Promise.resolve({ mode: 'opfs-sahpool' })),
  ),
  closeArchive: vi.fn<SessionWorker['closeArchive']>(
    overrides.closeArchive ?? (() => Promise.resolve()),
  ),
  scanFolder: vi.fn<SessionWorker['scanFolder']>(
    overrides.scanFolder ?? (() => Promise.resolve(scanWith(2))),
  ),
  assignScan: vi.fn<SessionWorker['assignScan']>(
    overrides.assignScan ?? (() => Promise.resolve()),
  ),
  removeArchiveIndex: vi.fn<SessionWorker['removeArchiveIndex']>(
    overrides.removeArchiveIndex ??
      (() => Promise.resolve({ kind: 'removed' })),
  ),
});

const inMemoryWorker = () =>
  fakeWorker({
    initStorage: () => Promise.resolve({ mode: 'memory', reason: 'x' }),
  });

/** Hands out `workers` in turn, one per connect, and fails the one at `index` on demand. */
function fakeConnections(...workers: ReturnType<typeof fakeWorker>[]) {
  const connections: {
    onFailure: (error: WorkerFailedError) => void;
    terminate: () => void;
  }[] = [];
  const connect = (
    onFailure: (error: WorkerFailedError) => void,
  ): WorkerConnection => {
    const worker = workers[connections.length];
    if (!worker) throw new Error('no fake worker left to connect');
    const terminate = vi.fn();
    connections.push({ onFailure, terminate });
    return {
      api: worker as unknown as Comlink.Remote<AppWorkerApi>,
      terminate,
    };
  };
  const failWorker = (index = 0) =>
    elementAt(connections, index).onFailure(
      new WorkerFailedError(WORKER_STOPPED),
    );
  return { connect, connections, failWorker };
}

/** Connects `workers` in turn: the first at construction, the next one on each retry. */
function sessionOf(
  workers: ReturnType<typeof fakeWorker>[],
  archiveParam: string | null = null,
) {
  const shownParams: (string | null)[] = [];
  const { connect, connections, failWorker } = fakeConnections(...workers);
  const session = new AppSession(connect, {
    readArchiveParam: () => archiveParam,
    showArchiveParam: (archiveId) => {
      shownParams.push(archiveId);
    },
  });
  return { session, shownParams, connections, failWorker };
}

function sessionWith(
  worker = fakeWorker(),
  archiveParam: string | null = null,
) {
  return { ...sessionOf([worker], archiveParam), worker };
}

async function started(worker = fakeWorker()) {
  const opened = sessionWith(worker);
  await opened.session.start();
  return opened;
}

async function openedArchive(worker = fakeWorker()) {
  const opened = await started(worker);
  await opened.session.open(source);
  return opened;
}

const inboxAndSent = scanOf([
  detectedMailbox('Inbox', 100),
  detectedMailbox('Sent', 50),
]);
const archiveOnly = scanOf([detectedMailbox('Archive', 70)]);

/** Remembers `mail` with Inbox and Sent, closes it, and opens a `mail` folder with an Archive until asked. */
async function askedAboutSameName() {
  const opened = await openedArchive(
    fakeWorker({ scanFolder: () => Promise.resolve(inboxAndSent) }),
  );
  await opened.session.close();
  opened.worker.scanFolder.mockResolvedValue(archiveOnly);
  const opening = opened.session.open(source);
  await vi.waitFor(() =>
    expect(opened.session.state.folderMismatch).toEqual({
      kind: 'same-name',
      rootName: 'mail',
    }),
  );
  return { ...opened, opening };
}

/** Opens `mail`, then reopens a folder of that name with an Archive until the question is asked after its scan. */
async function askedAboutOtherMailboxes(worker = fakeWorker()) {
  const opened = await openedArchive(worker);
  opened.worker.scanFolder.mockResolvedValueOnce(archiveOnly);
  const reopening = opened.session.reopen(source, 'mail');
  await vi.waitFor(() =>
    expect(opened.session.state.folderMismatch).toEqual({
      kind: 'other-mailboxes',
    }),
  );
  return { ...opened, reopening };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase('exhumail');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('delete failed'));
  });
}

const recordA: ArchiveRecord = { id: 'a', rootName: 'a', lastOpenedAt: 1 };

describe('AppSession', () => {
  beforeEach(deleteDatabase);

  describe('start', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('stops when another tab holds the storage', async () => {
      const { session } = sessionWith(
        fakeWorker({
          initStorage: () =>
            Promise.resolve({ mode: 'locked', reason: 'held elsewhere' }),
        }),
      );

      await session.start();

      expect(session.state.view).toEqual({ kind: 'locked' });
      expect(session.state.storage).toBeUndefined();
    });

    it('shows a startup error when the storage does not start', async () => {
      const error = new Error('no pool');
      const { session } = sessionWith(
        fakeWorker({ initStorage: () => Promise.reject(error) }),
      );

      await session.start();

      expect(session.state.view).toEqual({
        kind: 'startup-error',
        reason: describeError(error),
        hadStarted: false,
      });
    });

    it('says plainly that the search engine did not load and logs the detail', async () => {
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const sent = new EngineLoadError('RuntimeError: Aborted(NetworkError)');
      // Comlink hands the page a plain Error with the name and message of the one thrown.
      const received = Object.assign(new Error(sent.message), {
        name: sent.name,
      });
      const { session } = sessionWith(
        fakeWorker({ initStorage: () => Promise.reject(received) }),
      );

      await session.start();

      expect(session.state.view).toEqual({
        kind: 'startup-error',
        reason: ENGINE_NOT_LOADED,
        hadStarted: false,
      });
      expect(consoleError).toHaveBeenCalledExactlyOnceWith(
        'The search engine did not load:',
        'EngineLoadError: RuntimeError: Aborted(NetworkError)',
      );
    });

    it('stays on starting while the worker never answers', async () => {
      const { session } = sessionWith(
        fakeWorker({ initStorage: () => new Promise(() => undefined) }),
      );

      void session.start();
      await new Promise((resolve) => setTimeout(resolve));

      expect(session.state.view).toEqual({ kind: 'starting' });
    });

    it('starts on the start screen with what is remembered', async () => {
      await saveArchive(recordA);

      const { session } = await started();

      expect(session.state.view).toEqual({ kind: 'start' });
      expect(session.state.remembered).toEqual([recordA]);
      expect(session.state.storage).toEqual({ mode: 'opfs-sahpool' });
    });

    it('starts without remembered archives when they cannot be listed', async () => {
      vi.stubGlobal('indexedDB', {
        open: () => {
          throw new DOMException('storage disabled', 'SecurityError');
        },
      });

      const { session } = await started();

      expect(session.state.remembered).toEqual([]);
      expect(session.state.view).toEqual({ kind: 'start' });
    });

    it('opens the archive the startup choice names under its id', async () => {
      await saveArchive({
        id: 'archive-a',
        rootName: 'Archive A',
        handle: storedHandle('Renamed'),
        lastOpenedAt: 1,
      });
      const { session, worker } = sessionWith(fakeWorker(), 'archive-a');

      await session.start();

      const [stored] = await listArchives();
      expect(worker.scanFolder).toHaveBeenCalledOnce();
      expect(worker.scanFolder.mock.calls[0]).toEqual([
        { kind: 'handle', handle: stored?.handle },
        'archive-a',
      ]);
      expect(session.state.view).toMatchObject({
        kind: 'archive',
        archiveId: 'archive-a',
      });
    });

    it('rewrites the address with the archive id it read before anything else', () => {
      const { session, shownParams } = sessionWith(
        fakeWorker({ initStorage: () => new Promise(() => undefined) }),
        'work',
      );

      void session.start();

      expect(shownParams).toEqual(['work']);
    });

    it('starts with the startup notice', async () => {
      const { session } = sessionWith(fakeWorker(), 'unknown');

      await session.start();

      expect(session.state.view).toEqual({
        kind: 'start',
        notice: { kind: 'unknown-archive', archiveId: 'unknown' },
      });
    });
  });

  describe('open', () => {
    it('scans, then shows the opened archive and names it in the URL', async () => {
      const scan = deferred<ScanResult>();
      const { session, shownParams } = await started(
        fakeWorker({ scanFolder: () => scan.promise }),
      );

      const opening = session.open(source);

      expect(session.state.view).toEqual({
        kind: 'scanning',
        rootName: 'mail',
      });
      scan.resolve(scanWith(2));
      await opening;
      expect(session.state.view).toMatchObject({
        kind: 'archive',
        openCount: 1,
        archiveId: 'mail',
        scan: scanWith(2),
        record: { id: 'mail' },
      });
      expect(shownParams).toEqual([null, 'mail']);
    });

    it('ignores an open while scanning', async () => {
      const scan = deferred<ScanResult>();
      const { session, worker } = await started(
        fakeWorker({ scanFolder: () => scan.promise }),
      );

      const opening = session.open(source);
      await session.open({ ...source, rootName: 'other' });
      scan.resolve(scanWith(2));
      await opening;

      expect(worker.scanFolder).toHaveBeenCalledExactlyOnceWith(source, 'mail');
      expect(session.state.view).toMatchObject({ archiveId: 'mail' });
    });

    it('shows the no-archive result', async () => {
      const { session, worker } = await started(
        fakeWorker({ scanFolder: () => Promise.resolve(scanWith(0)) }),
      );

      await session.open(source);

      expect(session.state.view).toEqual({
        kind: 'start',
        noArchive: { rootName: 'mail', counts: counts({ mailboxes: 0 }) },
      });
      expect(worker.closeArchive).not.toHaveBeenCalled();
    });

    it('shows an unreadable folder as a notice', async () => {
      const error = new Error('gone');
      const { session, shownParams } = await started(
        fakeWorker({ scanFolder: () => Promise.reject(error) }),
      );

      await session.open(source);

      expect(session.state.view).toEqual({
        kind: 'start',
        notice: {
          kind: 'unreadable',
          rootName: 'mail',
          reason: describeError(error),
        },
      });
      expect(shownParams).toEqual([null]);
    });

    it('opens the same archive again under a new open count', async () => {
      const { session } = await openedArchive();

      await session.open(source);

      expect(session.state.view).toMatchObject({
        kind: 'archive',
        openCount: 2,
        archiveId: 'mail',
      });
    });

    it('remembers that the open folder was picked as files', async () => {
      const { session } = await started();

      await session.open({ kind: 'files', rootName: 'mail', files: [] });

      expect(session.state.view).toMatchObject({ sourceKind: 'files' });
    });

    it('remembers that the open folder came with a handle', async () => {
      const { session } = await started();

      await session.open({ kind: 'handle', handle: storedHandle('mail') });

      expect(session.state.view).toMatchObject({ sourceKind: 'handle' });
    });

    it('asks about a same-named folder with other mailboxes and keeps both when declined', async () => {
      const { session, worker, opening } = await askedAboutSameName();
      expect(session.state.view.kind).toBe('scanning');

      session.answerFolderMismatch(false);
      expect(session.state.folderMismatch).toBeUndefined();
      await opening;

      expect(session.state.view).toMatchObject({
        kind: 'archive',
        archiveId: 'mail-2',
      });
      expect(worker.assignScan).toHaveBeenCalledExactlyOnceWith('mail-2');
    });

    it('updates the remembered archive once accepted', async () => {
      const { session, worker, opening } = await askedAboutSameName();

      session.answerFolderMismatch(true);
      await opening;

      expect(session.state.folderMismatch).toBeUndefined();
      expect(session.state.view).toMatchObject({
        kind: 'archive',
        archiveId: 'mail',
      });
      expect(worker.assignScan).not.toHaveBeenCalled();
    });
  });

  describe('reopen', () => {
    const other: FolderSource = { ...source, rootName: 'other' };

    async function askingForOther() {
      const opened = await openedArchive();
      const view = opened.session.state.view;
      const reopening = opened.session.reopen(other, 'mail');
      await vi.waitFor(() =>
        expect(opened.session.state.folderMismatch).toEqual({
          kind: 'other-folder',
        }),
      );
      return { ...opened, view, reopening };
    }

    it('asks before binding another folder and changes nothing when declined', async () => {
      const { session, worker, view, reopening } = await askingForOther();
      expect(session.state.view).toBe(view);

      session.answerFolderMismatch(false);
      await reopening;

      expect(session.state.folderMismatch).toBeUndefined();
      expect(session.state.view).toBe(view);
      expect(worker.scanFolder).toHaveBeenCalledOnce();
    });

    it('binds another folder once accepted', async () => {
      const { session, worker, reopening } = await askingForOther();
      const scan = deferred<ScanResult>();
      worker.scanFolder.mockImplementationOnce(() => scan.promise);

      session.answerFolderMismatch(true);
      expect(session.state.folderMismatch).toBeUndefined();
      await vi.waitFor(() =>
        expect(session.state.view).toEqual({
          kind: 'scanning',
          rootName: 'other',
        }),
      );
      scan.resolve(scanWith(2));
      await reopening;

      expect(worker.scanFolder).toHaveBeenLastCalledWith(other, 'mail');
      expect(session.state.view).toMatchObject({
        kind: 'archive',
        openCount: 2,
        archiveId: 'mail',
        record: { id: 'mail', rootName: 'mail' },
      });
    });

    it('binds its own folder without asking', async () => {
      const { session, worker } = await openedArchive();

      await session.reopen(source, 'mail');

      expect(worker.scanFolder).toHaveBeenLastCalledWith(source, 'mail');
      expect(session.state.view).toMatchObject({ openCount: 2 });
    });

    it('takes the source kind of a folder picked again', async () => {
      const { session } = await started();
      await session.open({ kind: 'handle', handle: storedHandle('mail') });

      await session.reopen(source, 'mail');

      expect(session.state.view).toMatchObject({
        openCount: 2,
        sourceKind: 'files',
      });
    });

    it('ignores a reopen while asking or outside the archive view', async () => {
      const { session, worker, reopening } = await askingForOther();

      await session.reopen(source, 'mail');
      session.answerFolderMismatch(false);
      await reopening;
      await session.close();
      await session.reopen(source, 'mail');

      expect(worker.scanFolder).toHaveBeenCalledOnce();
      expect(session.state.view).toEqual({
        kind: 'start',
        closedArchiveId: 'mail',
      });
    });

    it('ignores a second reopen while the first reads the remembered archive', async () => {
      const { session, worker } = await openedArchive();

      await Promise.all([
        session.reopen(source, 'mail'),
        session.reopen(source, 'mail'),
      ]);

      expect(worker.scanFolder).toHaveBeenCalledTimes(2);
      expect(session.state.view).toMatchObject({
        kind: 'archive',
        openCount: 2,
      });
    });

    it('ignores a second reopen of another folder while the first reads the remembered archive', async () => {
      const { session } = await openedArchive();
      const view = session.state.view;

      const first = session.reopen(other, 'mail');
      const second = session.reopen(other, 'mail');
      await vi.waitFor(() =>
        expect(session.state.folderMismatch).toEqual({ kind: 'other-folder' }),
      );
      session.answerFolderMismatch(false);
      await Promise.all([first, second]);

      expect(session.state.folderMismatch).toBeUndefined();
      expect(session.state.view).toBe(view);
    });

    it('changes nothing on an answer nobody asked for', async () => {
      const { session } = await openedArchive();
      const state = session.state;

      session.answerFolderMismatch(true);

      expect(session.state).toBe(state);
    });

    describe('a same-named folder with other mailboxes', () => {
      it('asks after the scan in words that allow its own folder, unlike the question before a scan', async () => {
        const { session, reopening } = await askedAboutOtherMailboxes();
        const asked = session.state.folderMismatch;
        session.answerFolderMismatch(false);
        await reopening;
        const other = session.reopen({ ...source, rootName: 'other' }, 'mail');
        await vi.waitFor(() =>
          expect(session.state.folderMismatch).toBeDefined(),
        );
        const askedBeforeScan = session.state.folderMismatch;
        session.answerFolderMismatch(false);
        await other;

        expect(asked && describeFolderMismatch(asked).question).toBe(
          "This folder has the archive's name, but some of its mailboxes are smaller or gone. Use it for this archive?",
        );
        expect(
          askedBeforeScan && describeFolderMismatch(askedBeforeScan).question,
        ).toBe(
          'This folder is not the one this archive was made from. Use it anyway?',
        );
      });

      it('opens the archive from its index when a reopen is declined after its scan', async () => {
        const closing = deferred<void>();
        const { session, worker, shownParams, reopening } =
          await askedAboutOtherMailboxes();
        expect(worker.scanFolder).toHaveBeenCalledTimes(2);
        worker.closeArchive.mockImplementationOnce(() => closing.promise);

        session.answerFolderMismatch(false);
        await vi.waitFor(() =>
          expect(worker.closeArchive).toHaveBeenCalledOnce(),
        );
        expect(session.state.view.kind).toBe('scanning');
        closing.resolve();
        await reopening;

        expect(session.state.view).toMatchObject({
          kind: 'archive',
          openCount: 2,
          archiveId: 'mail',
          record: { id: 'mail', rootName: 'mail' },
        });
        expect(session.state.view).not.toHaveProperty('scan');
        expect(session.state.view).not.toHaveProperty('sourceKind');
        expect(shownParams.at(-1)).toBe('mail');
        expect((await listArchives())[0]?.fingerprint).toEqual(
          scanFingerprint(scanWith(2).mailboxes),
        );
        await session.close();
        expect(worker.closeArchive).toHaveBeenCalledTimes(2);
        expect(session.state.view).toEqual({
          kind: 'start',
          closedArchiveId: 'mail',
        });
      });

      it('returns to the start screen when a reopen is declined after its scan and the index does not persist', async () => {
        const { session, worker, shownParams, reopening } =
          await askedAboutOtherMailboxes(inMemoryWorker());

        session.answerFolderMismatch(false);
        await reopening;

        expect(worker.closeArchive).toHaveBeenCalledOnce();
        expect(session.state.view).toEqual({ kind: 'start' });
        expect(shownParams.at(-1)).toBeNull();
        expect(session.state.remembered.map(({ id }) => id)).toEqual(['mail']);
      });
    });

    describe('a reopen that finds no mail', () => {
      it('closes the archive when a reopen finds no mailboxes', async () => {
        const closing = deferred<void>();
        const { session, worker, shownParams } = await openedArchive();
        worker.scanFolder.mockResolvedValueOnce(scanWith(0));
        worker.closeArchive.mockImplementationOnce(() => closing.promise);

        const reopening = session.reopen(source, 'mail');
        await vi.waitFor(() => expect(worker.closeArchive).toHaveBeenCalled());

        expect(session.state.view.kind).not.toBe('start');
        closing.resolve();
        await reopening;
        expect(worker.closeArchive).toHaveBeenCalledOnce();
        expect(session.state.view).toEqual({
          kind: 'start',
          noArchive: { rootName: 'mail', counts: scanWith(0).counts },
        });
        expect(shownParams.at(-1)).toBeNull();
      });

      it('closes the archive when a reopen cannot read the folder', async () => {
        const error = new DOMException('denied', 'NotAllowedError');
        const { session, worker, shownParams } = await openedArchive();
        worker.scanFolder.mockRejectedValueOnce(error);
        const before = worker.closeArchive.mock.calls.length;

        await session.reopen(source, 'mail');

        expect(worker.closeArchive.mock.calls.length).toBe(before + 1);
        expect(session.state.view).toEqual({
          kind: 'start',
          notice: {
            kind: 'unreadable',
            rootName: 'mail',
            reason: describeError(error),
          },
        });
        expect(shownParams.at(-1)).toBeNull();
      });

      it('says when the archive could not be closed after a reopen', async () => {
        const error = new Error('busy');
        const { session, worker } = await openedArchive();
        worker.scanFolder.mockResolvedValueOnce(scanWith(0));
        worker.closeArchive.mockRejectedValueOnce(error);

        await session.reopen(source, 'mail');

        expect(session.state.view).toEqual({
          kind: 'start',
          notice: { kind: 'close-failed', reason: describeError(error) },
          noArchive: { rootName: 'mail', counts: scanWith(0).counts },
        });
      });
    });
  });

  describe('reopenRemembered', () => {
    const remembered: ArchiveRecord = {
      id: 'archive-a',
      rootName: 'Archive A',
      handle: storedHandle('Renamed'),
      lastOpenedAt: 1,
    };

    it('asks for permission before its first await', async () => {
      const { session } = await started();
      const { handle, requestPermission } = handleAnswering('Renamed', () =>
        Promise.resolve('granted'),
      );

      const reopening = session.reopenRemembered(remembered, handle);

      expect(requestPermission).toHaveBeenCalledExactlyOnceWith({
        mode: 'read',
      });
      await reopening;
    });

    it('opens a remembered folder under its id once permission is granted', async () => {
      const { session, worker } = await started();
      const { handle } = handleAnswering('Renamed', () =>
        Promise.resolve('granted'),
      );

      await session.reopenRemembered(remembered, handle);

      expect(worker.scanFolder).toHaveBeenCalledExactlyOnceWith(
        { kind: 'handle', handle },
        'archive-a',
      );
      expect(session.state.view).toMatchObject({
        kind: 'archive',
        archiveId: 'archive-a',
      });
    });

    it('reopens a remembered folder whose handle cannot ask for permission', async () => {
      const { session, worker } = await started();
      const handle = storedHandle('Renamed');

      await session.reopenRemembered(remembered, handle);

      expect(worker.scanFolder).toHaveBeenCalledExactlyOnceWith(
        { kind: 'handle', handle },
        'archive-a',
      );
      expect(session.state.view).toMatchObject({
        kind: 'archive',
        archiveId: 'archive-a',
      });
    });

    it('shows a notice when permission is not granted when the index does not persist', async () => {
      const { session, worker } = await started(inMemoryWorker());
      const { handle } = handleAnswering('Renamed', () =>
        Promise.resolve('denied'),
      );

      await session.reopenRemembered(remembered, handle);

      expect(session.state.view).toEqual({
        kind: 'start',
        notice: { kind: 'no-permission', rootName: 'Archive A' },
      });
      expect(worker.scanFolder).not.toHaveBeenCalled();
    });

    it('shows a failed permission request as unreadable when the index does not persist', async () => {
      const error = new DOMException('gone', 'NotFoundError');
      const { session, worker } = await started(inMemoryWorker());
      const { handle } = handleAnswering('Renamed', () =>
        Promise.reject(error),
      );

      await session.reopenRemembered(remembered, handle);

      expect(session.state.view).toEqual({
        kind: 'start',
        notice: {
          kind: 'unreadable',
          rootName: 'Archive A',
          reason: describeError(error),
        },
      });
      expect(worker.scanFolder).not.toHaveBeenCalled();
    });

    it('ignores a remembered reopen while scanning', async () => {
      const scan = deferred<ScanResult>();
      const { session, worker } = await started(
        fakeWorker({ scanFolder: () => scan.promise }),
      );

      const opening = session.open(source);
      await session.reopenRemembered(remembered, storedHandle('Renamed'));
      scan.resolve(scanWith(2));
      await opening;

      expect(worker.scanFolder).toHaveBeenCalledOnce();
      expect(session.state.view).toMatchObject({ archiveId: 'mail' });
    });

    it('ignores a remembered reopen without permission while scanning', async () => {
      const scan = deferred<ScanResult>();
      const { session, worker } = await started(
        fakeWorker({ scanFolder: () => scan.promise }),
      );
      const { handle, requestPermission } = handleAnswering('Renamed', () =>
        Promise.resolve('denied'),
      );

      const opening = session.open(source);
      await session.reopenRemembered(remembered, handle);
      scan.resolve(scanWith(2));
      await opening;

      expect(requestPermission).not.toHaveBeenCalled();
      expect(worker.closeArchive).not.toHaveBeenCalled();
      expect(session.state.view).toMatchObject({ archiveId: 'mail' });
    });

    describe('leaves a scan that started while permission was asked', () => {
      async function permissionAnsweredDuringScan(
        answer: (
          permission: ReturnType<typeof deferred<PermissionState>>,
        ) => void,
      ) {
        const scan = deferred<ScanResult>();
        const permission = deferred<PermissionState>();
        const { session, worker } = await started(
          fakeWorker({ scanFolder: () => scan.promise }),
        );
        const { handle } = handleAnswering('Renamed', () => permission.promise);

        const reopening = session.reopenRemembered(remembered, handle);
        const opening = session.open(source);
        answer(permission);
        await reopening;

        expect(worker.closeArchive).not.toHaveBeenCalled();
        expect(session.state.view).toEqual({
          kind: 'scanning',
          rootName: 'mail',
        });

        scan.resolve(scanWith(2));
        await opening;

        expect(session.state.view).toMatchObject({
          kind: 'archive',
          archiveId: 'mail',
        });
      }

      it('when permission is denied', async () => {
        await permissionAnsweredDuringScan((permission) =>
          permission.resolve('denied'),
        );
      });

      it('when the permission request fails', async () => {
        await permissionAnsweredDuringScan((permission) =>
          permission.reject(new DOMException('gone', 'NotFoundError')),
        );
      });
    });
  });

  describe('remembered archives keep their id', () => {
    it('starts a remembered archive under its id after a same-named one was removed', async () => {
      await saveArchive({
        id: 'mail-2',
        rootName: 'mail',
        handle: storedHandle('mail'),
        lastOpenedAt: 1,
      });
      const { session, worker, shownParams } = sessionWith();

      await session.start();

      expect(worker.scanFolder.mock.calls[0]?.[1]).toBe('mail-2');
      expect(session.state.view).toMatchObject({
        kind: 'archive',
        archiveId: 'mail-2',
      });
      expect(shownParams.at(-1)).toBe('mail-2');
      const records = await listArchives();
      expect(records.map(({ id }) => id)).toEqual(['mail-2']);
      expect(records[0]?.handle).toMatchObject({ name: 'mail' });
      expect(records[0]?.lastOpenedAt).toBeGreaterThan(1);
    });

    it('reopens a remembered archive under its id after a same-named one was removed', async () => {
      await saveArchive({
        id: 'mail-2',
        rootName: 'mail',
        handle: storedHandle('mail'),
        lastOpenedAt: 1,
      });
      const { session, worker } = sessionWith(fakeWorker(), 'unknown');
      await session.start();
      const record = elementAt(session.state.remembered, 0);
      const { handle } = handleAnswering('mail', () =>
        Promise.resolve('granted'),
      );

      await session.reopenRemembered(record, handle);

      expect(worker.scanFolder.mock.calls[0]?.[1]).toBe('mail-2');
      expect(session.state.view).toMatchObject({
        kind: 'archive',
        archiveId: 'mail-2',
      });
      expect((await listArchives()).map(({ id }) => id)).toEqual(['mail-2']);
    });

    it('starts the archive the URL names under its id', async () => {
      await saveArchive({
        id: 'mail',
        rootName: 'mail',
        handle: storedHandle('mail'),
        lastOpenedAt: 2,
      });
      await saveArchive({
        id: 'mail-2',
        rootName: 'mail',
        handle: storedHandle('mail'),
        lastOpenedAt: 1,
      });
      const { session, worker } = sessionWith(fakeWorker(), 'mail-2');

      await session.start();

      expect(worker.scanFolder).toHaveBeenCalledOnce();
      expect(worker.scanFolder.mock.calls[0]?.[1]).toBe('mail-2');
      expect(session.state.view).toMatchObject({ archiveId: 'mail-2' });
    });

    it('starts a folder bound to an archive under that archive', async () => {
      await saveArchive({
        id: 'reader-cases',
        rootName: 'reader-cases',
        handle: storedHandle('thebat-mail'),
        lastOpenedAt: 1,
      });
      const { session, worker } = sessionWith();

      await session.start();

      expect(worker.scanFolder.mock.calls[0]?.[1]).toBe('reader-cases');
      expect(session.state.view).toMatchObject({
        kind: 'archive',
        archiveId: 'reader-cases',
        record: { id: 'reader-cases', rootName: 'reader-cases' },
      });
      expect((await listArchives()).map(({ id }) => id)).toEqual([
        'reader-cases',
      ]);
    });
  });

  describe('a remembered folder that cannot be read', () => {
    const record: ArchiveRecord = {
      id: 'mail',
      rootName: 'mail',
      handle: storedHandle('mail'),
      lastOpenedAt: 1,
    };
    const gone = new DOMException('gone', 'NotFoundError');

    it('opens a remembered archive from its index when its folder is gone', async () => {
      await saveArchive(record);
      const { session, worker, shownParams } = sessionWith(
        fakeWorker({ scanFolder: () => Promise.reject(gone) }),
      );

      await session.start();

      expect(session.state.view).toMatchObject({
        kind: 'archive',
        archiveId: 'mail',
        record: { id: 'mail' },
        folderUnavailable: { kind: 'unreadable', reason: describeError(gone) },
      });
      expect(session.state.view).not.toHaveProperty('scan');
      expect(session.state.view).not.toHaveProperty('sourceKind');
      expect(worker.closeArchive).toHaveBeenCalledOnce();
      expect(shownParams.at(-1)).toBe('mail');
    });

    it('opens from the index when permission is denied', async () => {
      const { session, worker, shownParams } = sessionWith(
        fakeWorker(),
        'unknown',
      );
      await session.start();
      const { handle } = handleAnswering('mail', () =>
        Promise.resolve('denied'),
      );

      await session.reopenRemembered(record, handle);

      expect(session.state.view).toMatchObject({
        kind: 'archive',
        archiveId: 'mail',
        record,
        folderUnavailable: { kind: 'no-permission' },
      });
      expect(worker.scanFolder).not.toHaveBeenCalled();
      expect(worker.closeArchive).toHaveBeenCalledOnce();
      expect(shownParams.at(-1)).toBe('mail');
    });

    it('opens from the index when the permission request fails', async () => {
      const { session, worker } = sessionWith(fakeWorker(), 'unknown');
      await session.start();
      const { handle } = handleAnswering('mail', () => Promise.reject(gone));

      await session.reopenRemembered(record, handle);

      expect(session.state.view).toMatchObject({
        kind: 'archive',
        archiveId: 'mail',
        folderUnavailable: { kind: 'unreadable', reason: describeError(gone) },
      });
      expect(worker.scanFolder).not.toHaveBeenCalled();
    });

    it('keeps the notice for a gone folder when the index does not persist', async () => {
      await saveArchive(record);
      const worker = inMemoryWorker();
      worker.scanFolder.mockRejectedValue(gone);
      const { session } = sessionWith(worker);

      await session.start();

      expect(session.state.view).toEqual({
        kind: 'start',
        notice: {
          kind: 'unreadable',
          rootName: 'mail',
          reason: describeError(gone),
        },
      });
      expect(worker.closeArchive).not.toHaveBeenCalled();
    });

    it('shows a failed close of the index as a notice', async () => {
      await saveArchive(record);
      const error = new Error('busy');
      const { session } = sessionWith(
        fakeWorker({
          scanFolder: () => Promise.reject(gone),
          closeArchive: () => Promise.reject(error),
        }),
      );

      await session.start();

      expect(session.state.view).toEqual({
        kind: 'start',
        notice: { kind: 'close-failed', reason: describeError(error) },
      });
    });
  });

  describe('openIndexed', () => {
    it('opens a remembered archive from its index', async () => {
      const { session, worker, shownParams } = await started();

      await session.openIndexed(recordA);

      expect(worker.closeArchive).toHaveBeenCalledOnce();
      expect(session.state.view).toEqual({
        kind: 'archive',
        openCount: 1,
        archiveId: 'a',
        record: recordA,
      });
      expect(shownParams).toEqual([null, 'a']);
    });

    it('keeps no source kind for an archive opened from its index', async () => {
      const { session } = await openedArchive();

      await session.openIndexed(recordA);

      expect(session.state.view).toMatchObject({ archiveId: 'a' });
      expect(session.state.view).not.toHaveProperty('sourceKind');
    });

    it('shows a failed close as a notice', async () => {
      const error = new Error('busy');
      const { session, shownParams } = await started(
        fakeWorker({ closeArchive: () => Promise.reject(error) }),
      );

      await session.openIndexed(recordA);

      expect(session.state.view).toEqual({
        kind: 'start',
        notice: { kind: 'close-failed', reason: describeError(error) },
      });
      expect(shownParams).toEqual([null]);
    });

    it('ignores an open from the index while scanning', async () => {
      const scan = deferred<ScanResult>();
      const { session, worker } = await started(
        fakeWorker({ scanFolder: () => scan.promise }),
      );

      const opening = session.open(source);
      await session.openIndexed(recordA);
      scan.resolve(scanWith(2));
      await opening;

      expect(worker.closeArchive).not.toHaveBeenCalled();
      expect(session.state.view).toMatchObject({ archiveId: 'mail' });
    });
  });

  describe('close', () => {
    it('closes back to the start screen', async () => {
      const { session, worker, shownParams } = await openedArchive();

      await session.close();

      expect(worker.closeArchive).toHaveBeenCalledOnce();
      expect(session.state.view).toEqual({
        kind: 'start',
        closedArchiveId: 'mail',
      });
      expect(shownParams).toEqual([null, 'mail', null]);
      expect(session.state.remembered).toEqual(await listArchives());
      expect(session.state.remembered).toHaveLength(1);
    });

    it('names the closed archive for the start screen', async () => {
      const { session } = await openedArchive();

      await session.close();

      expect(session.state.view).toMatchObject({
        kind: 'start',
        closedArchiveId: 'mail',
      });
    });

    it('says why the archive could not be closed', async () => {
      const error = new Error('busy');
      const { session, shownParams } = await openedArchive(
        fakeWorker({ closeArchive: () => Promise.reject(error) }),
      );

      await session.close();

      expect(session.state.view).toEqual({
        kind: 'start',
        notice: { kind: 'close-failed', reason: describeError(error) },
        closedArchiveId: 'mail',
      });
      expect(shownParams).toEqual([null, 'mail', null]);
    });

    it('ignores a close while an open scans', async () => {
      const scan = deferred<ScanResult>();
      const { session, worker } = await started(
        fakeWorker({ scanFolder: () => scan.promise }),
      );

      const opening = session.open(source);
      await session.close();
      scan.resolve(scanWith(2));
      await opening;

      expect(worker.closeArchive).not.toHaveBeenCalled();
      expect(session.state.view).toMatchObject({
        kind: 'archive',
        archiveId: 'mail',
      });
    });

    it('stops the archive view before the worker closes the archive', async () => {
      const closing = deferred<void>();
      const { session, worker } = await openedArchive();
      worker.closeArchive.mockImplementationOnce(() => closing.promise);
      const onLeave = vi.fn(() => {
        expect(worker.closeArchive).not.toHaveBeenCalled();
      });

      const close = session.close(onLeave);

      expect(onLeave).toHaveBeenCalledOnce();
      closing.resolve();
      await close;
      expect(session.state.view).toEqual({
        kind: 'start',
        closedArchiveId: 'mail',
      });
    });

    it('ignores a reopen while closing', async () => {
      const closing = deferred<void>();
      const { session, worker } = await openedArchive();
      worker.closeArchive.mockImplementationOnce(() => closing.promise);

      const close = session.close();
      await session.reopen(source, 'mail');
      closing.resolve();
      await close;

      expect(worker.scanFolder).toHaveBeenCalledOnce();
      expect(session.state.view).toEqual({
        kind: 'start',
        closedArchiveId: 'mail',
      });
    });

    it.each<[string, (session: AppSession) => Promise<void>]>([
      ['reads the remembered archive', () => Promise.resolve()],
      [
        'scans',
        (session) =>
          vi.waitFor(() => expect(session.state.view.kind).toBe('scanning')),
      ],
    ])('ignores a close while a reopen %s', async (_, reopenReached) => {
      const scan = deferred<ScanResult>();
      const { session, worker } = await openedArchive();
      worker.scanFolder.mockImplementationOnce(() => scan.promise);

      const onLeave = vi.fn();

      const reopening = session.reopen(source, 'mail');
      await reopenReached(session);
      await session.close(onLeave);
      scan.resolve(scanWith(2));
      await reopening;

      expect(onLeave).not.toHaveBeenCalled();
      expect(worker.closeArchive).not.toHaveBeenCalled();
      expect(session.state.view).toMatchObject({
        kind: 'archive',
        openCount: 2,
      });
    });
  });

  describe('remove', () => {
    beforeEach(() => saveArchive(recordA));

    it('removes an archive and says so', async () => {
      const { session, worker } = await started();

      await session.remove(recordA);

      expect(worker.removeArchiveIndex).toHaveBeenCalledExactlyOnceWith('a');
      expect(session.state.view).toEqual({
        kind: 'start',
        notice: { kind: 'removed', rootName: 'a' },
      });
      expect(session.state.remembered).toEqual([]);
    });

    it('says why a removal failed', async () => {
      const { session } = await started(
        fakeWorker({
          removeArchiveIndex: () =>
            Promise.resolve({ kind: 'locked', reason: 'in use' }),
        }),
      );

      await session.remove(recordA);

      expect(session.state.view).toEqual({
        kind: 'start',
        notice: { kind: 'remove-failed', rootName: 'a', reason: 'in use' },
      });
      expect(session.state.remembered).toEqual([recordA]);
    });

    it('removes only from the start screen', async () => {
      const { session, worker } = await openedArchive();
      const view = session.state.view;

      await session.remove(recordA);

      expect(worker.removeArchiveIndex).not.toHaveBeenCalled();
      expect(session.state.view).toBe(view);
    });

    it('leaves a view that changed during the removal', async () => {
      const removal = deferred<{ kind: 'removed' }>();
      const { session } = await started(
        fakeWorker({ removeArchiveIndex: () => removal.promise }),
      );

      const removing = session.remove(recordA);
      await session.open(source);
      const view = session.state.view;
      removal.resolve({ kind: 'removed' });
      await removing;

      expect(session.state.view).toBe(view);
      expect(session.state.remembered.map(({ id }) => id)).toEqual(['mail']);
    });
  });

  describe('when the worker fails', () => {
    const couldNotStart = {
      kind: 'startup-error',
      reason: WORKER_STOPPED,
      hadStarted: false,
    };
    const stoppedWorking = { ...couldNotStart, hadStarted: true };
    const stopped = () => new WorkerFailedError(WORKER_STOPPED);

    it('shows the startup error when the worker fails while starting', () => {
      const { session, failWorker } = sessionWith(
        fakeWorker({ initStorage: () => new Promise(() => undefined) }),
      );

      void session.start();
      failWorker();

      expect(session.state.view).toEqual(couldNotStart);
    });

    it('stays on the startup error when the failed start answers', async () => {
      const storage = deferred<{ mode: 'opfs-sahpool' }>();
      const { session, failWorker } = sessionWith(
        fakeWorker({ initStorage: () => storage.promise }),
      );

      const starting = session.start();
      failWorker();
      storage.reject(stopped());
      await starting;

      expect(session.state.view).toEqual(couldNotStart);
    });

    it('drops a storage answer that comes after the worker failed', async () => {
      const storage = deferred<{ mode: 'opfs-sahpool' }>();
      const { session, failWorker } = sessionWith(
        fakeWorker({ initStorage: () => storage.promise }),
      );

      const starting = session.start();
      failWorker();
      storage.resolve({ mode: 'opfs-sahpool' });
      await starting;

      expect(session.state.view).toEqual(couldNotStart);
      expect(session.state.storage).toBeUndefined();
    });

    it('does not open the remembered archive once the worker failed', async () => {
      await saveArchive({
        id: 'archive-a',
        rootName: 'Archive A',
        handle: storedHandle('Renamed'),
        lastOpenedAt: 1,
      });
      const { session, worker, failWorker } = sessionWith(
        fakeWorker(),
        'archive-a',
      );
      const unsubscribe = session.subscribe(() => {
        if (!session.state.storage) return;
        unsubscribe();
        failWorker();
      });

      await session.start();

      expect(session.state.view).toEqual(stoppedWorking);
      expect(worker.scanFolder).not.toHaveBeenCalled();
    });

    it('leaves the scan for the startup error', async () => {
      const scan = deferred<ScanResult>();
      const { session, worker, failWorker } = await started(
        fakeWorker({ scanFolder: () => scan.promise }),
      );

      const opening = session.open(source);
      expect(session.state.view.kind).toBe('scanning');
      await vi.waitFor(() => expect(worker.scanFolder).toHaveBeenCalled());
      failWorker();
      expect(session.state.view).toEqual(stoppedWorking);
      scan.reject(stopped());
      await opening;

      expect(session.state.view).toEqual(stoppedWorking);
    });

    it('leaves the scan of a remembered folder for the startup error', async () => {
      const scan = deferred<ScanResult>();
      const { session, worker, failWorker } = await started(
        fakeWorker({ scanFolder: () => scan.promise }),
      );

      const reopening = session.reopenRemembered(recordA, storedHandle('a'));
      await vi.waitFor(() => expect(worker.scanFolder).toHaveBeenCalled());
      failWorker();
      scan.resolve(scanWith(2));
      await reopening;

      expect(session.state.view).toEqual(stoppedWorking);
    });

    it('leaves an unreadable remembered folder for the startup error', async () => {
      const scan = deferred<ScanResult>();
      const { session, worker, failWorker } = await started(
        fakeWorker({ scanFolder: () => scan.promise }),
      );

      const reopening = session.reopenRemembered(recordA, storedHandle('a'));
      await vi.waitFor(() => expect(worker.scanFolder).toHaveBeenCalled());
      failWorker();
      scan.reject(new DOMException('gone', 'NotFoundError'));
      await reopening;

      expect(session.state.view).toEqual(stoppedWorking);
      expect(worker.closeArchive).not.toHaveBeenCalled();
    });

    it('leaves the index of an unreadable folder for the startup error', async () => {
      const close = deferred<undefined>();
      const { session, worker, failWorker, shownParams } = await started(
        fakeWorker({
          scanFolder: () =>
            Promise.reject(new DOMException('gone', 'NotFoundError')),
          closeArchive: () => close.promise,
        }),
      );

      const reopening = session.reopenRemembered(recordA, storedHandle('a'));
      await vi.waitFor(() => expect(worker.closeArchive).toHaveBeenCalled());
      failWorker();
      close.resolve(undefined);
      await reopening;

      expect(session.state.view).toEqual(stoppedWorking);
      expect(shownParams).toEqual([null]);
    });

    it('leaves a denied permission for the startup error', async () => {
      const permission = deferred<PermissionState>();
      const { session, worker, failWorker } = await started();
      const { handle } = handleAnswering('a', () => permission.promise);

      const reopening = session.reopenRemembered(recordA, handle);
      failWorker();
      permission.resolve('denied');
      await reopening;

      expect(session.state.view).toEqual(stoppedWorking);
      expect(worker.closeArchive).not.toHaveBeenCalled();
    });

    it('leaves a failed permission request for the startup error', async () => {
      const permission = deferred<PermissionState>();
      const { session, worker, failWorker } = await started();
      const { handle } = handleAnswering('a', () => permission.promise);

      const reopening = session.reopenRemembered(recordA, handle);
      failWorker();
      permission.reject(new DOMException('gone', 'NotFoundError'));
      await reopening;

      expect(session.state.view).toEqual(stoppedWorking);
      expect(worker.closeArchive).not.toHaveBeenCalled();
    });

    it('leaves the archive for the startup error', async () => {
      const { session, failWorker } = await openedArchive();
      expect(session.state.view.kind).toBe('archive');

      failWorker();

      expect(session.state.view).toEqual(stoppedWorking);
    });

    it('says the app stopped working when the worker fails on the start screen', async () => {
      const { session, failWorker } = await started();
      expect(session.state.view.kind).toBe('start');

      failWorker();

      expect(session.state.view).toEqual(stoppedWorking);
    });

    it('declines a pending folder question when the worker fails', async () => {
      const { session, worker, failWorker } = await openedArchive();
      const reopening = session.reopen(
        { ...source, rootName: 'other' },
        'mail',
      );
      await vi.waitFor(() =>
        expect(session.state.folderMismatch).toEqual({ kind: 'other-folder' }),
      );

      failWorker();

      expect(session.state.folderMismatch).toBeUndefined();
      await reopening;
      expect(worker.scanFolder).toHaveBeenCalledOnce();
      expect(session.state.view).toEqual(stoppedWorking);
    });

    it('declines a folder question asked after the scan when the worker fails', async () => {
      const { session, worker, failWorker, reopening } =
        await askedAboutOtherMailboxes();

      failWorker();

      expect(session.state.folderMismatch).toBeUndefined();
      await reopening;
      expect(worker.closeArchive).not.toHaveBeenCalled();
      expect(session.state.view).toEqual(stoppedWorking);
    });

    it('declines a pending same-name question when the worker fails', async () => {
      const { session, worker, failWorker, opening } =
        await askedAboutSameName();
      worker.assignScan.mockRejectedValue(stopped());

      failWorker();

      expect(session.state.folderMismatch).toBeUndefined();
      await opening;
      expect(worker.assignScan).toHaveBeenCalledExactlyOnceWith('mail-2');
      expect(session.state.view).toEqual(stoppedWorking);
      expect((await listArchives()).map(({ id }) => id)).toEqual(['mail']);
    });

    it('asks nothing about a scan that lands after the worker failed', async () => {
      const scan = deferred<ScanResult>();
      const { session, worker, failWorker } = await openedArchive(
        fakeWorker({ scanFolder: () => Promise.resolve(inboxAndSent) }),
      );
      await session.close();
      worker.scanFolder.mockImplementation(() => scan.promise);
      const asked: unknown[] = [];
      session.subscribe(() => asked.push(session.state.folderMismatch));

      const opening = session.open(source);
      await vi.waitFor(() =>
        expect(worker.scanFolder).toHaveBeenCalledTimes(2),
      );
      worker.assignScan.mockRejectedValue(stopped());
      failWorker();
      scan.resolve(archiveOnly);
      await vi.waitFor(() => expect(worker.assignScan).toHaveBeenCalled());
      await opening;

      expect(asked.filter((mismatch) => mismatch !== undefined)).toEqual([]);
      expect(session.state.view).toEqual(stoppedWorking);
      expect((await listArchives()).map(({ id }) => id)).toEqual(['mail']);
    });

    it('drops a reopen of its own folder that the worker failed during', async () => {
      const { session, failWorker } = await openedArchive();

      const reopening = session.reopen(source, 'mail');
      failWorker();
      await reopening;

      expect(session.state.view).toEqual(stoppedWorking);
    });

    it.each<
      [
        string,
        (permission: ReturnType<typeof deferred<PermissionState>>) => void,
      ]
    >([
      ['granted', (permission) => permission.resolve('granted')],
      ['failed', (permission) => permission.reject(new Error('gone'))],
    ])(
      'drops a permission request that is %s after the worker failed',
      async (_, answer) => {
        const { session, worker, failWorker } = await started();
        const permission = deferred<PermissionState>();
        const handle = {
          kind: 'directory',
          name: 'Renamed',
          requestPermission: () => permission.promise,
        } as unknown as FileSystemDirectoryHandle;

        const reopening = session.reopenRemembered(recordA, handle);
        failWorker();
        answer(permission);
        await reopening;

        expect(session.state.view).toEqual(stoppedWorking);
        expect(worker.scanFolder).not.toHaveBeenCalled();
      },
    );

    it.each<[string, (closing: ReturnType<typeof deferred<void>>) => void]>([
      ['closes', (closing) => closing.resolve()],
      ['fails', (closing) => closing.reject(stopped())],
    ])(
      'drops an open from the index whose close %s after the worker failed',
      async (_, answer) => {
        const closing = deferred<void>();
        const { session, shownParams, failWorker } = await started(
          fakeWorker({ closeArchive: () => closing.promise }),
        );

        const opening = session.openIndexed(recordA);
        failWorker();
        answer(closing);
        await opening;

        expect(session.state.view).toEqual(stoppedWorking);
        expect(shownParams).toEqual([null]);
      },
    );

    it('drops a close that answers after the worker failed', async () => {
      const closing = deferred<void>();
      const { session, worker, shownParams, failWorker } =
        await openedArchive();
      worker.closeArchive.mockImplementationOnce(() => closing.promise);

      const close = session.close();
      failWorker();
      closing.reject(stopped());
      await close;

      expect(session.state.view).toEqual(stoppedWorking);
      expect(shownParams).toEqual([null, 'mail']);
    });

    it('drops a close when the worker fails while the archives are listed', async () => {
      const { connect, failWorker } = fakeConnections(fakeWorker());
      const session = new AppSession(connect, {
        readArchiveParam: () => null,
        showArchiveParam: (archiveId) => {
          if (archiveId === null && session.state.view.kind === 'archive') {
            failWorker();
          }
        },
      });
      await session.start();
      await session.open(source);

      await session.close();

      expect(session.state.view).toEqual(stoppedWorking);
    });

    it('hands the archive view the worker it started with', () => {
      const { session, worker } = sessionWith();

      expect(session.state.worker).toBe(worker);
    });
  });

  describe('retry', () => {
    const failingStart = () =>
      fakeWorker({ initStorage: () => Promise.reject(new Error('wasm')) });

    it('tries again with a fresh worker after a startup error', async () => {
      const second = fakeWorker();
      const { session, connections } = sessionOf([failingStart(), second]);
      await session.start();
      expect(session.state.view.kind).toBe('startup-error');

      await session.retry();

      expect(connections).toHaveLength(2);
      expect(connections[0]?.terminate).toHaveBeenCalledOnce();
      expect(connections[1]?.terminate).not.toHaveBeenCalled();
      expect(session.state.worker).toBe(second);
      expect(session.state.view.kind).toBe('start');
    });

    it('starts the fresh worker without the storage of the failed one', async () => {
      const storage = deferred<{ mode: 'opfs-sahpool' }>();
      const second = fakeWorker({ initStorage: () => storage.promise });
      const { session, failWorker } = sessionOf([fakeWorker(), second]);
      await session.start();
      failWorker();

      const retrying = session.retry();

      expect(session.state.view).toEqual({ kind: 'starting' });
      expect(session.state.storage).toBeUndefined();
      expect(session.state.worker).toBe(second);
      storage.resolve({ mode: 'opfs-sahpool' });
      await retrying;
      expect(session.state.view.kind).toBe('start');
    });

    it('tries again from the locked view', async () => {
      const { session } = sessionOf([
        fakeWorker({
          initStorage: () =>
            Promise.resolve({ mode: 'locked', reason: 'busy' }),
        }),
        fakeWorker(),
      ]);
      await session.start();
      expect(session.state.view.kind).toBe('locked');

      await session.retry();

      expect(session.state.view.kind).toBe('start');
      expect(session.state.storage).toEqual({ mode: 'opfs-sahpool' });
    });

    it('tries again after the worker failed', async () => {
      const { session, failWorker } = sessionOf([
        fakeWorker({ initStorage: () => new Promise(() => undefined) }),
        fakeWorker(),
      ]);
      void session.start();
      failWorker();

      await session.retry();

      expect(session.state.view.kind).toBe('start');
    });

    it('says the app stopped working when the fresh worker fails after it started', async () => {
      const { session, failWorker } = sessionOf([failingStart(), fakeWorker()]);
      await session.start();
      expect(session.state.view).toMatchObject({ hadStarted: false });
      await session.retry();

      failWorker(1);

      expect(session.state.view).toEqual({
        kind: 'startup-error',
        reason: WORKER_STOPPED,
        hadStarted: true,
      });
    });

    it('starts one fresh worker for a double retry', async () => {
      const { session, connections } = sessionOf([
        failingStart(),
        fakeWorker(),
      ]);
      await session.start();

      await Promise.all([session.retry(), session.retry()]);

      expect(connections).toHaveLength(2);
      expect(session.state.view.kind).toBe('start');
    });

    it('does nothing on retry outside the error views', async () => {
      const { session, connections } = sessionOf([fakeWorker(), fakeWorker()]);
      await session.start();
      const { view } = session.state;

      await session.retry();

      expect(connections).toHaveLength(1);
      expect(connections[0]?.terminate).not.toHaveBeenCalled();
      expect(session.state.view).toBe(view);
    });

    it('drops what the failed worker answers after a retry', async () => {
      const scan = deferred<ScanResult>();
      const first = fakeWorker({ scanFolder: () => scan.promise });
      const { session, failWorker } = sessionOf([first, fakeWorker()]);
      await session.start();
      const opening = session.open(source);
      await vi.waitFor(() => expect(first.scanFolder).toHaveBeenCalled());
      failWorker();
      await session.retry();
      expect(session.state.view.kind).toBe('start');

      scan.resolve(scanWith(2));
      await opening;

      expect(session.state.view.kind).toBe('start');
    });

    it.each<
      [
        string,
        (
          session: AppSession,
          worker: ReturnType<typeof fakeWorker>,
          stoppedCall: () => Promise<never>,
        ) => Promise<void>,
      ]
    >([
      [
        'close',
        (session, worker, stoppedCall) => {
          worker.closeArchive.mockImplementationOnce(stoppedCall);
          return session.close();
        },
      ],
      [
        'reopen',
        (session, worker, stoppedCall) => {
          worker.scanFolder.mockImplementationOnce(stoppedCall);
          return session.reopen(source, 'mail');
        },
      ],
    ])(
      'closes and opens again after a retry from a failure during a %s',
      async (_, leave) => {
        const stop = deferred<never>();
        let reached = false;
        const first = fakeWorker();
        const second = fakeWorker();
        const { session, failWorker } = sessionOf([first, second]);
        await session.start();
        await session.open(source);

        const leaving = leave(session, first, () => {
          reached = true;
          return stop.promise;
        });
        await vi.waitFor(() => expect(reached).toBe(true));
        failWorker();
        // The real connection rejects every pending call once the worker stopped.
        stop.reject(new WorkerFailedError(WORKER_STOPPED));
        await leaving;
        await session.retry();
        await session.open(source);
        await session.close();

        expect(second.closeArchive).toHaveBeenCalledOnce();
        expect(session.state.view).toEqual({
          kind: 'start',
          closedArchiveId: 'mail',
        });
      },
    );
  });

  it('shows a notice on the start screen', async () => {
    const { session } = await started();

    session.showNotice({ kind: 'not-a-single-folder' });

    expect(session.state.view).toEqual({
      kind: 'start',
      notice: { kind: 'not-a-single-folder' },
    });
  });

  it('publishes each change to its subscribers', async () => {
    const { session } = await started();
    const listener = vi.fn();
    const unsubscribe = session.subscribe(listener);

    session.showNotice({ kind: 'not-a-single-folder' });
    unsubscribe();
    session.showNotice({ kind: 'not-a-single-folder' });

    expect(listener).toHaveBeenCalledOnce();
  });
});
