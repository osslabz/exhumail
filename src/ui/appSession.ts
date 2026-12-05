import type * as Comlink from 'comlink';
import type { ScanResult } from '../core/archive/model';
import { describeError } from '../core/errors';
import type { AppWorkerApi, FolderSource } from '../worker/api';
import type { StorageStatus } from '../worker/storagePool';
import { listArchives, type ArchiveRecord } from './archives/archiveStore';
import {
  openFolder,
  reopenFolder,
  rootNameOf,
  type OpenOutcome,
} from './archives/openFolder';
import { removeArchive } from './archives/removeArchive';
import { chooseStartup } from './archives/startup';
import type { NoArchiveResult, StartNotice } from './start/startNotice';
import { StateStore, type StateSource } from './stateStore';
import type {
  ConnectWorker,
  WorkerConnection,
  WorkerFailedError,
} from './workerConnection';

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
  | { kind: 'start'; notice?: StartNotice; noArchive?: NoArchiveResult }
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
    };

export interface AppState {
  readonly view: AppView;
  readonly storage: OpenStorage | undefined;
  readonly remembered: readonly ArchiveRecord[];
  /** True while the user is asked whether to use a folder that isn't the archive's own. */
  readonly askingFolderMismatch: boolean;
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

  constructor(
    private readonly connect: ConnectWorker,
    private readonly options: AppSessionOptions,
  ) {
    this.connection = this.connectWorker();
    this.store = new StateStore<AppState>({
      view: { kind: 'starting' },
      storage: undefined,
      remembered: [],
      askingFolderMismatch: false,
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
      await this.openStartupChoice(connection, this.options.readArchiveParam());
    } catch (error) {
      if (!this.isCurrent(connection)) return;
      this.store.update({ view: this.errorView(describeError(error)) });
    }
  }

  /** From the startup error or the locked view: stops the worker, starts a fresh one and starts again. Elsewhere it does nothing. */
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
    await this.openSource(source);
  }

  /** The archive stays on screen while the user is asked, so declining changes nothing. */
  async reopen(source: FolderSource, archiveId: string): Promise<void> {
    if (this.state.view.kind !== 'archive' || this.answerFolderMismatchWith) {
      return;
    }
    const { connection } = this;
    const outcome = await reopenFolder(
      connection.api,
      source,
      archiveId,
      () => this.askToUseFolder(),
      () => {
        if (!this.isCurrent(connection)) return;
        this.store.update({
          view: { kind: 'scanning', rootName: rootNameOf(source) },
        });
      },
    );
    if (outcome.kind !== 'declined' && this.isCurrent(connection)) {
      this.show(outcome, source.kind);
    }
  }

  answerFolderMismatch(accepted: boolean): void {
    const answer = this.answerFolderMismatchWith;
    if (!answer) return;
    this.answerFolderMismatchWith = undefined;
    this.store.update({ askingFolderMismatch: false });
    answer(accepted);
  }

  /** Asks for read permission before its first await, while the click's user activation lasts, then opens the folder. */
  async reopenRemembered(
    record: ArchiveRecord,
    handle: FileSystemDirectoryHandle,
  ): Promise<void> {
    const { rootName } = record;
    const { connection } = this;
    let permission: PermissionState;
    try {
      permission =
        (await handle.requestPermission?.({ mode: 'read' })) ?? 'granted';
    } catch (error) {
      if (!this.isCurrent(connection)) return;
      this.showNotice({
        kind: 'unreadable',
        rootName,
        reason: describeError(error),
      });
      return;
    }
    if (!this.isCurrent(connection)) return;
    if (permission === 'granted') await this.openRemembered(record, handle);
    else this.showNotice({ kind: 'no-permission', rootName });
  }

  async openIndexed(record: ArchiveRecord): Promise<void> {
    if (this.state.view.kind === 'scanning') return;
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
    this.showArchive({ archiveId: record.id, record });
  }

  /** Opens the archive a changed address names, as startup would. Outside the start and archive views, and while a folder question is asked, it does nothing. */
  async openArchiveParam(): Promise<void> {
    const archiveId = this.options.readArchiveParam();
    const { view } = this.state;
    if (archiveId === null || this.answerFolderMismatchWith) return;
    if (view.kind === 'archive') {
      if (view.archiveId === archiveId) return;
      await this.leaveArchiveFor(archiveId);
    } else if (view.kind === 'start') {
      await this.openStartupChoice(this.connection, archiveId);
    }
  }

  async close(): Promise<void> {
    const { connection } = this;
    let notice: StartNotice | undefined;
    try {
      await connection.api.closeArchive();
    } catch (error) {
      notice = { kind: 'close-failed', reason: describeError(error) };
    }
    if (!this.isCurrent(connection)) return;
    this.options.showArchiveParam(null);
    const remembered = await listArchivesOrEmpty();
    if (!this.isCurrent(connection)) return;
    this.store.update({ remembered, view: { kind: 'start', notice } });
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
      askingFolderMismatch: false,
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

  /** Lists what is remembered and opens the archive `archiveParam` names, or the most recent one for null. */
  private async openStartupChoice(
    connection: WorkerConnection,
    archiveParam: string | null,
  ): Promise<void> {
    const remembered = await listArchivesOrEmpty();
    this.store.update({ remembered });
    const choice = await chooseStartup(remembered, archiveParam);
    if (!this.isCurrent(connection)) return;
    if (choice.kind === 'open') {
      await this.openRemembered(choice.record, choice.handle);
    } else {
      this.store.update({ view: { kind: 'start', notice: choice.notice } });
    }
  }

  // The archive view goes first, so an index run that the close cancels reports to nobody.
  private async leaveArchiveFor(archiveId: string): Promise<void> {
    const { connection } = this;
    this.store.update({ view: { kind: 'start' } });
    try {
      await connection.api.closeArchive();
    } catch (error) {
      if (!this.isCurrent(connection)) return;
      this.showNotice({ kind: 'close-failed', reason: describeError(error) });
      return;
    }
    await this.openStartupChoice(connection, archiveId);
  }

  private async openRemembered(
    record: ArchiveRecord,
    handle: FileSystemDirectoryHandle,
  ): Promise<void> {
    await this.openSource({ kind: 'handle', handle }, record.id);
  }

  /** `archiveId` opens the folder as that archive instead of the one its name leads to. */
  private async openSource(
    source: FolderSource,
    archiveId?: string,
  ): Promise<void> {
    if (this.state.view.kind === 'scanning') return;
    const { connection } = this;
    this.store.update({
      view: { kind: 'scanning', rootName: rootNameOf(source) },
    });
    const outcome = await openFolder(connection.api, source, archiveId);
    if (this.isCurrent(connection)) this.show(outcome, source.kind);
  }

  private askToUseFolder(): Promise<boolean> {
    return new Promise((resolve) => {
      this.answerFolderMismatchWith = resolve;
      this.store.update({ askingFolderMismatch: true });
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
