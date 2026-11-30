import type { ScanResult } from '../core/archive/model';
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
}
