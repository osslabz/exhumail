import type { BuildFlavor } from '../../build/cspPolicies';

export type CheckStatus = 'supported' | 'unsupported' | 'error';

export type CheckId =
  | 'worker.module'
  | 'worker.blob'
  | 'wasm.instantiate'
  | 'idb.readWrite'
  | 'idb.storeDirectoryHandle'
  | 'api.showDirectoryPicker'
  | 'api.handlePermissions'
  | 'api.webkitdirectory'
  | 'api.webkitGetAsEntry'
  | 'opfs.mainThread'
  | 'opfs.syncAccessHandle'
  | 'sqlite.init'
  | 'sqlite.opfsSahpool'
  | 'sqlite.fts5Unicode61'
  | 'sqlite.fts5Trigram'
  | 'sqlite.contentlessDelete'
  | 'persist.reload'
  | 'storage.persist'
  | 'storage.estimate';

export const WORKER_CHECK_IDS: readonly CheckId[] = [
  'opfs.syncAccessHandle',
  'sqlite.init',
  'sqlite.opfsSahpool',
  'sqlite.fts5Unicode61',
  'sqlite.fts5Trigram',
  'sqlite.contentlessDelete',
  'persist.reload',
];

export interface CheckResult {
  id: CheckId;
  status: CheckStatus;
  detail: string;
}

export interface ProbeReport {
  build: BuildFlavor;
  origin: string;
  userAgent: string;
  sqliteVersion: string | null;
  checks: CheckResult[];
  cspViolations: string[];
}
