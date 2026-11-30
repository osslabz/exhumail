import type { FtsSelfTestResult } from '../core/search/ftsSelfTest';
import type { StorageMode } from './openDatabase';

export interface AppSelfTestReport {
  storage: StorageMode;
  fallbackReason?: string;
  fts: FtsSelfTestResult;
}

export interface PickedFile {
  path: string;
  file: File;
}

export interface PickedFolder {
  rootName: string;
  files: PickedFile[];
}

export interface AppWorkerApi {
  selfTest(): Promise<AppSelfTestReport>;
}
