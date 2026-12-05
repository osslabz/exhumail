import type { ScanResult } from '../core/archive/model';
import type { IndexReport } from '../core/index/indexReport';
import type { IndexProgress } from '../core/index/types';
import type { MessageView } from '../core/parse/readMessage';
import type { FolderCount } from '../core/query/folderCounts';
import type {
  SearchRequest,
  SearchResponse,
} from '../core/query/searchMessages';
import type {
  IndexOutcome,
  OpenIndexOutcome,
  StartIndexOptions,
} from './indexSession';
import type { OpenIndexOptions, RemoveIndexOutcome } from './indexDatabase';
import type { FileReadMode, ReadBlob } from './source/fileReads';
import type { StorageStatus } from './storagePool';

export type { StorageMode, StorageStatus } from './storagePool';

export interface PickedFile {
  path: string;
  /** `null` when the browser could not read the file. */
  file: File | null;
}

export interface PickedFolder {
  rootName: string;
  files: PickedFile[];
  unreadableDirectories?: string[];
}

export type FolderSource =
  | { kind: 'handle'; handle: FileSystemDirectoryHandle }
  | ({ kind: 'files' } & PickedFolder);

export interface LocationInfo {
  /** Unique per copy; two copies in one folder share `folderPath`. */
  id: number;
  folderPath: string;
  deleted: boolean;
  /** True when the message is listed in this copy's folder. */
  listed: boolean;
  /** The copy the message was read from. */
  shown: boolean;
}

export type MessageOutcome =
  | {
      kind: 'loaded';
      message: MessageView;
      /** The message as stored, for download. */
      content: Uint8Array;
      locations: LocationInfo[];
    }
  | {
      kind: 'parse-failed';
      reason: string;
      content: Uint8Array;
      locations: LocationInfo[];
    }
  | { kind: 'files-unavailable'; locations: LocationInfo[] }
  | { kind: 'stale'; locations: LocationInfo[] }
  | { kind: 'unreadable'; reason: string; locations: LocationInfo[] }
  | { kind: 'not-found' };

export type RawMessageOutcome =
  | { kind: 'loaded'; text: string; size: number; truncated: boolean }
  | { kind: 'files-unavailable' }
  | { kind: 'stale' }
  | { kind: 'unreadable'; reason: string }
  | { kind: 'not-found' };

export interface AppWorkerApi {
  /** Called once at start with a sample Blob and `Comlink.proxy(readBlobOnMainThread)`; the worker keeps the proxy only when it cannot read the sample. */
  setUpFileReads(sample: Blob, readBlob: ReadBlob): Promise<FileReadMode>;
  initStorage(): Promise<StorageStatus>;
  /** `archiveId` is the archive the folder belongs to; `startIndex` refuses the scan for any other open index. */
  scanFolder(source: FolderSource, archiveId: string): Promise<ScanResult>;
  /** Gives the latest scan to `archiveId` once the UI has decided which archive the folder is; rejects without a fresh scan. */
  assignScan(archiveId: string): Promise<void>;
  openIndex(
    archiveId: string,
    options?: OpenIndexOptions,
  ): Promise<OpenIndexOutcome>;
  /** The UI passes `Comlink.proxy(onProgress)`; the worker releases it after the run. */
  startIndex(
    options: StartIndexOptions,
    onProgress: (progress: IndexProgress) => void,
  ): Promise<IndexOutcome>;
  cancelIndex(): Promise<void>;
  /** `archiveId` names the index the caller expects; a call for another open index rejects with OtherArchiveOpenError. */
  search(archiveId: string, request: SearchRequest): Promise<SearchResponse>;
  listFolders(
    archiveId: string,
    options: { includeDeleted: boolean },
  ): Promise<FolderCount[]>;
  getMessage(archiveId: string, messageId: number): Promise<MessageOutcome>;
  getRawMessage(
    archiveId: string,
    messageId: number,
  ): Promise<RawMessageOutcome>;
  getIndexReport(archiveId: string): Promise<IndexReport>;
  closeArchive(): Promise<void>;
  /** Deletes the archive's index from this browser; the mail files are never touched. */
  removeArchiveIndex(archiveId: string): Promise<RemoveIndexOutcome>;
}
