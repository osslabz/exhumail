import type { ScanResult } from '../core/archive/model';
import type { StorageStatus } from './storagePool';

export interface PickedFile {
  path: string;
  file: File;
}

export interface PickedFolder {
  rootName: string;
  files: PickedFile[];
}

export type FolderSource =
  | { kind: 'handle'; handle: FileSystemDirectoryHandle }
  | ({ kind: 'files' } & PickedFolder);

export interface AppWorkerApi {
  initStorage(): Promise<StorageStatus>;
  scanFolder(source: FolderSource): Promise<ScanResult>;
}
