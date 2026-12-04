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

export type OpenStorage = Exclude<StorageStatus, { mode: 'locked' }>;

export type AppView =
  | { kind: 'starting' }
  | { kind: 'locked' }
  | { kind: 'startup-error'; reason: string }
  | { kind: 'start'; notice?: StartNotice; noArchive?: NoArchiveResult }
  | { kind: 'scanning'; rootName: string }
  | {
      kind: 'archive';
      /** Remounts the archive view when the same archive is opened again. */
      openCount: number;
      archiveId: string;
      scan?: ScanResult;
      record?: ArchiveRecord;
    };

export interface AppState {
  readonly view: AppView;
  readonly storage: OpenStorage | undefined;
  readonly remembered: readonly ArchiveRecord[];
  /** True while the user is asked whether to use a folder that isn't the archive's own. */
  readonly askingFolderMismatch: boolean;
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
  private readonly store = new StateStore<AppState>({
    view: { kind: 'starting' },
    storage: undefined,
    remembered: [],
    askingFolderMismatch: false,
  });
  private openCount = 0;
  private answerFolderMismatchWith: ((accepted: boolean) => void) | undefined;

  constructor(
    private readonly worker: Comlink.Remote<AppWorkerApi>,
    private readonly options: AppSessionOptions,
  ) {}

  get state(): AppState {
    return this.store.state;
  }

  subscribe(listener: () => void): () => void {
    return this.store.subscribe(listener);
  }

  async start(): Promise<void> {
    try {
      const status = await this.worker.initStorage();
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
      if (choice.kind === 'open') {
        await this.open({ kind: 'handle', handle: choice.handle });
      } else {
        this.store.update({ view: { kind: 'start', notice: choice.notice } });
      }
    } catch (error) {
      this.store.update({
        view: { kind: 'startup-error', reason: describeError(error) },
      });
    }
  }

  async open(source: FolderSource): Promise<void> {
    if (this.state.view.kind === 'scanning') return;
    this.store.update({
      view: { kind: 'scanning', rootName: rootNameOf(source) },
    });
    this.show(await openFolder(this.worker, source));
  }

  /** The archive stays on screen while the user is asked, so declining changes nothing. */
  async reopen(source: FolderSource, archiveId: string): Promise<void> {
    if (this.state.view.kind !== 'archive' || this.answerFolderMismatchWith) {
      return;
    }
    const outcome = await reopenFolder(
      this.worker,
      source,
      archiveId,
      () => this.askToUseFolder(),
      () =>
        this.store.update({
          view: { kind: 'scanning', rootName: rootNameOf(source) },
        }),
    );
    if (outcome.kind !== 'declined') this.show(outcome);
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
    let permission: PermissionState;
    try {
      permission =
        (await handle.requestPermission?.({ mode: 'read' })) ?? 'granted';
    } catch (error) {
      this.showNotice({
        kind: 'unreadable',
        rootName,
        reason: describeError(error),
      });
      return;
    }
    if (permission === 'granted') await this.open({ kind: 'handle', handle });
    else this.showNotice({ kind: 'no-permission', rootName });
  }

  async openIndexed(record: ArchiveRecord): Promise<void> {
    if (this.state.view.kind === 'scanning') return;
    try {
      await this.worker.closeArchive();
    } catch (error) {
      this.showNotice({ kind: 'close-failed', reason: describeError(error) });
      return;
    }
    this.options.showArchiveParam(record.id);
    this.showArchive({ archiveId: record.id, record });
  }

  async close(): Promise<void> {
    let notice: StartNotice | undefined;
    try {
      await this.worker.closeArchive();
    } catch (error) {
      notice = { kind: 'close-failed', reason: describeError(error) };
    }
    this.options.showArchiveParam(null);
    const remembered = await listArchivesOrEmpty();
    this.store.update({ remembered, view: { kind: 'start', notice } });
  }

  async remove(record: ArchiveRecord): Promise<void> {
    const startView = this.state.view;
    if (startView.kind !== 'start') return;
    const outcome = await removeArchive(this.worker, record.id);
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

  private show(outcome: OpenOutcome): void {
    switch (outcome.kind) {
      case 'opened':
        if (outcome.record) this.options.showArchiveParam(outcome.record.id);
        this.showArchive({
          archiveId: outcome.archiveId,
          scan: outcome.scan,
          record: outcome.record,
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
