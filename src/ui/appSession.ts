import type * as Comlink from 'comlink';
import type { ScanResult } from '../core/archive/model';
import { describeError, describeErrorForLog } from '../core/errors';
import type { AppWorkerApi, FolderSource, StorageStatus } from '../worker/api';
import type { FolderUnavailable } from './archive/folderUnavailable';
import {
  listArchives,
  type ArchiveRecord,
} from './rememberedArchives/archiveStore';
import {
  openFolder,
  reopenFolder,
  rootNameOf,
  type OpenFolderOptions,
  type OpenOutcome,
} from './rememberedArchives/openFolder';
import { removeArchive } from './rememberedArchives/removeArchive';
import { chooseStartup } from './rememberedArchives/startup';
import type { FolderMismatch } from './folderAccess/folderMismatch';
import type { NoArchiveResult, StartNotice } from './start/startNotice';
import { StateStore, type StateSource } from './stateStore';
import type {
  ConnectWorker,
  WorkerConnection,
  WorkerFailedError,
} from './workerConnection';

export const ENGINE_NOT_LOADED = 'Its search engine did not load. Try again.';

export type OpenStorage = Exclude<StorageStatus, { mode: 'locked' }>;

export type AppView =
  | { kind: 'starting' }
  | { kind: 'locked' }
  | {
      kind: 'startup-error';
      reason: string;
      /** True when storage had started before the error, so the app was running. */
      hadStarted: boolean;
    }
  | {
      kind: 'start';
      notice?: StartNotice;
      noArchive?: NoArchiveResult;
      /** The archive just closed, whose Reopen button takes focus. */
      closedArchiveId?: string;
    }
  | { kind: 'scanning'; rootName: string }
  | {
      kind: 'archive';
      /** Remounts the archive view when the same archive is opened again. */
      openCount: number;
      archiveId: string;
      scan?: ScanResult;
      record?: ArchiveRecord;
      /** How the open folder was picked; absent for an archive opened from its index. */
      sourceKind?: FolderSource['kind'];
      /** Why the archive's folder could not be read; the view then lists the index alone. */
      folderUnavailable?: FolderUnavailable;
    };

export interface AppState {
  readonly view: AppView;
  readonly storage: OpenStorage | undefined;
  readonly remembered: readonly ArchiveRecord[];
  /** The question the user is being asked about a folder; undefined while none is. */
  readonly folderMismatch: FolderMismatch | undefined;
  /** The current worker; the archive view talks to it. */
  readonly worker: Comlink.Remote<AppWorkerApi>;
}

export interface AppSessionOptions {
  readArchiveParam(): string | null;
  showArchiveParam(archiveId: string | null): void;
}

type ArchiveParts = Omit<
  Extract<AppView, { kind: 'archive' }>,
  'kind' | 'openCount'
>;

// Matched by name: the error crossed the worker boundary as a plain Error. The engine's own text goes to the console.
function startFailureReason(error: unknown): string {
  if (!(error instanceof Error) || error.name !== 'EngineLoadError') {
    return describeError(error);
  }
  console.error('The search engine did not load:', describeErrorForLog(error));
  return ENGINE_NOT_LOADED;
}

// Remembered archives are a convenience: without IndexedDB the start screen still works.
async function listArchivesOrEmpty(): Promise<ArchiveRecord[]> {
  try {
    return await listArchives();
  } catch {
    return [];
  }
}

export class AppSession implements StateSource<AppState> {
  private readonly store: StateStore<AppState>;
  private connection: WorkerConnection;
  private connectionFailed = false;
  private openCount = 0;
  private answerFolderMismatchWith: ((accepted: boolean) => void) | undefined;
  // A close changes no view until the worker answers, so the views alone cannot tell it is under way.
  private leavingOpenArchive = false;

  constructor(
    private readonly connect: ConnectWorker,
    private readonly options: AppSessionOptions,
  ) {
    this.connection = this.connectWorker();
    this.store = new StateStore<AppState>({
      view: { kind: 'starting' },
      storage: undefined,
      remembered: [],
      folderMismatch: undefined,
      worker: this.connection.api,
    });
  }

  get state(): AppState {
    return this.store.state;
  }

  subscribe(listener: () => void): () => void {
    return this.store.subscribe(listener);
  }

  async start(): Promise<void> {
    // An archive id in the query reaches the host with every request, so it goes first.
    this.options.showArchiveParam(this.options.readArchiveParam());
    const { connection } = this;
    try {
      const status = await connection.api.initStorage();
      if (!this.isCurrent(connection)) return;
      if (status.mode === 'locked') {
        this.store.update({ view: { kind: 'locked' } });
        return;
      }
      this.store.update({ storage: status });
      const remembered = await listArchivesOrEmpty();
      this.store.update({ remembered });
      const choice = await chooseStartup(
        remembered,
        this.options.readArchiveParam(),
      );
      if (!this.isCurrent(connection)) return;
      if (choice.kind === 'open') {
        await this.openRemembered(choice.record, choice.handle);
      } else if (choice.kind === 'folder-unavailable') {
        await this.fallBackToIndex(choice.record, {
          kind: 'unreadable',
          reason: choice.reason,
        });
      } else {
        this.store.update({ view: { kind: 'start', notice: choice.notice } });
      }
    } catch (error) {
      if (!this.isCurrent(connection)) return;
      this.store.update({ view: this.errorView(startFailureReason(error)) });
    }
  }

  /** From the startup error or the locked view: restarts with a fresh worker. Elsewhere it does nothing. */
  async retry(): Promise<void> {
    const { kind } = this.state.view;
    if (kind !== 'startup-error' && kind !== 'locked') return;
    this.connection.terminate();
    this.connection = this.connectWorker();
    this.connectionFailed = false;
    this.store.update({
      view: { kind: 'starting' },
      storage: undefined,
      worker: this.connection.api,
    });
    await this.start();
  }

  async open(source: FolderSource): Promise<void> {
    const { connection } = this;
    const outcome = await this.openSource(source, {
      confirmSameName: (rootName) =>
        this.ask(connection, { kind: 'same-name', rootName }),
    });
    if (outcome) this.show(outcome, source.kind);
  }

  /** Shows the archive while asking: declining before the scan changes nothing, declining after lists its index. */
  async reopen(source: FolderSource, archiveId: string): Promise<void> {
    await this.leaveOpenArchive(() => this.rebind(source, archiveId));
  }

  answerFolderMismatch(accepted: boolean): void {
    const answer = this.answerFolderMismatchWith;
    if (!answer) return;
    this.answerFolderMismatchWith = undefined;
    this.store.update({ folderMismatch: undefined });
    answer(accepted);
  }

  /** Asks for read permission before its first await, while the click's activation lasts, then opens the folder. */
  async reopenRemembered(
    record: ArchiveRecord,
    handle: FileSystemDirectoryHandle,
  ): Promise<void> {
    // The fallback to the index skips the scanning guard, so it is checked here and again after the prompt.
    if (this.isScanning()) return;
    const { connection } = this;
    let permission: PermissionState;
    try {
      permission =
        (await handle.requestPermission?.({ mode: 'read' })) ?? 'granted';
    } catch (error) {
      if (!this.isCurrent(connection) || this.isScanning()) return;
      await this.fallBackToIndex(record, {
        kind: 'unreadable',
        reason: describeError(error),
      });
      return;
    }
    if (!this.isCurrent(connection) || this.isScanning()) return;
    if (permission === 'granted') await this.openRemembered(record, handle);
    else await this.fallBackToIndex(record, { kind: 'no-permission' });
  }

  async openIndexed(record: ArchiveRecord): Promise<void> {
    if (this.state.view.kind === 'scanning') return;
    await this.openIndexOnly(record);
  }

  /** `onLeave` runs once the close is taken, before the worker closes the archive. */
  async close(onLeave: () => void = () => undefined): Promise<void> {
    await this.leaveOpenArchive((closedArchiveId) => {
      onLeave();
      return this.returnToStart({ closedArchiveId });
    });
  }

  async remove(record: ArchiveRecord): Promise<void> {
    const startView = this.state.view;
    if (startView.kind !== 'start') return;
    const outcome = await removeArchive(this.connection.api, record.id);
    const { rootName } = record;
    const notice: StartNotice =
      outcome.kind === 'removed'
        ? { kind: 'removed', rootName }
        : { kind: 'remove-failed', rootName, reason: outcome.reason };
    const remembered = await listArchivesOrEmpty();
    // A Reopen or Open folder during the removal owns the view now.
    this.store.update(
      this.state.view === startView
        ? { remembered, view: { kind: 'start', notice } }
        : { remembered },
    );
  }

  showNotice(notice: StartNotice): void {
    this.store.update({ view: { kind: 'start', notice } });
  }

  private connectWorker(): WorkerConnection {
    return this.connect((error) => this.fail(error));
  }

  private fail(error: WorkerFailedError): void {
    this.connectionFailed = true;
    this.answerFolderMismatch(false);
    this.store.update({
      view: this.errorView(error.message),
      folderMismatch: undefined,
    });
  }

  private errorView(reason: string): AppView {
    return {
      kind: 'startup-error',
      reason,
      hadStarted: this.state.storage !== undefined,
    };
  }

  /** A view change worked out with a connection that failed or was replaced is dropped. */
  private isCurrent(connection: WorkerConnection): boolean {
    return connection === this.connection && !this.connectionFailed;
  }

  private indexPersists(): boolean {
    return this.state.storage?.mode === 'opfs-sahpool';
  }

  // A method, so a check after an await is not narrowed away by the same check before it.
  private isScanning(): boolean {
    return this.state.view.kind === 'scanning';
  }

  private async openRemembered(
    record: ArchiveRecord,
    handle: FileSystemDirectoryHandle,
  ): Promise<void> {
    const outcome = await this.openSource(
      { kind: 'handle', handle },
      { archiveId: record.id, ownFolder: true },
    );
    if (outcome?.kind === 'unreadable') {
      await this.fallBackToIndex(record, {
        kind: 'unreadable',
        reason: outcome.reason,
      });
    } else if (outcome) {
      this.show(outcome, 'handle');
    }
  }

  /** Shows scanning and opens the folder; undefined when ignored mid-scan or the connection failed or was replaced. */
  private async openSource(
    source: FolderSource,
    options: OpenFolderOptions,
  ): Promise<OpenOutcome | undefined> {
    if (this.state.view.kind === 'scanning') return undefined;
    const { connection } = this;
    this.store.update({
      view: { kind: 'scanning', rootName: rootNameOf(source) },
    });
    const outcome = await openFolder(connection.api, source, options);
    return this.isCurrent(connection) ? outcome : undefined;
  }

  /** Lists a remembered archive from its index if that persists; otherwise says why the folder could not be read. */
  private async fallBackToIndex(
    record: ArchiveRecord,
    problem: FolderUnavailable,
  ): Promise<void> {
    if (this.indexPersists()) {
      await this.openIndexOnly(record, problem);
      return;
    }
    const { rootName } = record;
    this.showNotice(
      problem.kind === 'no-permission'
        ? { kind: 'no-permission', rootName }
        : { kind: 'unreadable', rootName, reason: problem.reason },
    );
  }

  private async openIndexOnly(
    record: ArchiveRecord,
    folderUnavailable?: FolderUnavailable,
  ): Promise<void> {
    const { connection } = this;
    try {
      await connection.api.closeArchive();
    } catch (error) {
      if (!this.isCurrent(connection)) return;
      this.showNotice({ kind: 'close-failed', reason: describeError(error) });
      return;
    }
    if (!this.isCurrent(connection)) return;
    this.options.showArchiveParam(record.id);
    this.showArchive({ archiveId: record.id, record, folderUnavailable });
  }

  /** Runs a close or a reopen from the archive view; ignored while another one is under way. */
  private async leaveOpenArchive(
    change: (openArchiveId: string) => Promise<void>,
  ): Promise<void> {
    const { view } = this.state;
    if (view.kind !== 'archive' || this.leavingOpenArchive) return;
    this.leavingOpenArchive = true;
    try {
      await change(view.archiveId);
    } finally {
      this.leavingOpenArchive = false;
    }
  }

  private async rebind(source: FolderSource, archiveId: string): Promise<void> {
    const { connection } = this;
    const outcome = await reopenFolder(connection.api, source, {
      archiveId,
      confirmDifferent: (mismatch) => this.ask(connection, mismatch),
      onBind: () => {
        if (!this.isCurrent(connection)) return;
        this.store.update({
          view: { kind: 'scanning', rootName: rootNameOf(source) },
        });
      },
    });
    if (!this.isCurrent(connection)) return;
    switch (outcome.kind) {
      case 'declined':
        // The scan replaced the folder the worker held, so the archive it left cannot come back as it was.
        if (outcome.scanned) {
          if (this.indexPersists()) await this.openIndexOnly(outcome.record);
          else await this.returnToStart({});
        }
        break;
      case 'opened':
        this.show(outcome, source.kind);
        break;
      case 'no-archive': {
        const { rootName, counts } = outcome.scan;
        await this.returnToStart({ noArchive: { rootName, counts } });
        break;
      }
      case 'unreadable':
        await this.returnToStart({ notice: { ...outcome } });
        break;
    }
  }

  /** Closes the worker's archive before showing the start screen, which never shows beside an open index. */
  private async returnToStart(result: {
    notice?: StartNotice;
    noArchive?: NoArchiveResult;
    closedArchiveId?: string;
  }): Promise<void> {
    const { connection } = this;
    let { notice } = result;
    try {
      await connection.api.closeArchive();
    } catch (error) {
      notice = { kind: 'close-failed', reason: describeError(error) };
    }
    if (!this.isCurrent(connection)) return;
    this.options.showArchiveParam(null);
    const remembered = await listArchivesOrEmpty();
    if (!this.isCurrent(connection)) return;
    this.store.update({
      remembered,
      view: {
        kind: 'start',
        notice,
        noArchive: result.noArchive,
        closedArchiveId: result.closedArchiveId,
      },
    });
  }

  /** Publishes the question and resolves with the answer; a failed or replaced connection asks nothing, gets a no. */
  private ask(
    connection: WorkerConnection,
    mismatch: FolderMismatch,
  ): Promise<boolean> {
    if (!this.isCurrent(connection)) return Promise.resolve(false);
    return new Promise((resolve) => {
      this.answerFolderMismatchWith = resolve;
      this.store.update({ folderMismatch: mismatch });
    });
  }

  private showArchive(parts: ArchiveParts): void {
    this.store.update({
      view: { kind: 'archive', openCount: (this.openCount += 1), ...parts },
    });
  }

  private show(outcome: OpenOutcome, sourceKind: FolderSource['kind']): void {
    switch (outcome.kind) {
      case 'opened':
        if (outcome.record) this.options.showArchiveParam(outcome.record.id);
        this.showArchive({
          archiveId: outcome.archiveId,
          scan: outcome.scan,
          record: outcome.record,
          sourceKind,
        });
        break;
      case 'no-archive':
        this.store.update({
          view: {
            kind: 'start',
            noArchive: {
              rootName: outcome.scan.rootName,
              counts: outcome.scan.counts,
            },
          },
        });
        break;
      case 'unreadable':
        this.store.update({ view: { kind: 'start', notice: { ...outcome } } });
        break;
    }
  }
}
