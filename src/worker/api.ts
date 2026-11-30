import type { FtsSelfTestResult } from '../core/search/ftsSelfTest';
import type { StorageMode } from './openDatabase';

export interface AppSelfTestReport {
  storage: StorageMode;
  fallbackReason?: string;
  fts: FtsSelfTestResult;
}

export interface AppWorkerApi {
  selfTest(): Promise<AppSelfTestReport>;
}
