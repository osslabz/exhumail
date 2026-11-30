import type { ScanResult } from '../core/archive/model';
import type { IndexProgress } from '../core/index/types';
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
import type { StorageStatus } from './storagePool';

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

export interface AppWorkerApi {
  initStorage(): Promise<StorageStatus>;
  scanFolder(source: FolderSource): Promise<ScanResult>;
  openIndex(archiveId: string): Promise<OpenIndexOutcome>;
  /** The UI passes `Comlink.proxy(onProgress)`; the worker releases it after the run. */
  startIndex(
    options: StartIndexOptions,
    onProgress: (progress: IndexProgress) => void,
  ): Promise<IndexOutcome>;
  cancelIndex(): Promise<void>;
  search(request: SearchRequest): Promise<SearchResponse>;
  listFolders(options: { includeDeleted: boolean }): Promise<FolderCount[]>;
}
