import type { CheckId, CheckStatus } from '../../../src/probe/report';
import type { StorageMode } from '../../../src/worker/api';
import type { Origin } from './fixtures';

export type ProjectName =
  | 'chromium'
  | 'firefox'
  | 'webkit'
  | 'chromium-file'
  | 'firefox-file'
  | 'webkit-file';

/** What one Playwright project's engine and origin support, from docs/browser-support.md and the probe. */
export interface EngineSupport {
  project: ProjectName;
  storageMode: StorageMode;
  folderPickerStandIn: boolean;
  serviceWorker: boolean;
  shippedFiles: boolean;
  workerReadsBlobs: boolean;
  probe: Readonly<Record<CheckId, CheckStatus>>;
  probeCspViolations: readonly string[];
}

const S = 'supported';
const U = 'unsupported';
const E = 'error';

/** The probe's phase 2 result per check; only the checks that differ between projects are passed. */
const probeResults = (
  differing: Pick<
    Record<CheckId, CheckStatus>,
    | 'worker.blob'
    | 'wasm.instantiate'
    | 'idb.storeDirectoryHandle'
    | 'api.showDirectoryPicker'
    | 'api.handlePermissions'
    | 'opfs.mainThread'
    | 'opfs.syncAccessHandle'
    | 'sqlite.opfsSahpool'
    | 'persist.reload'
    | 'storage.persist'
  >,
): Readonly<Record<CheckId, CheckStatus>> => ({
  'worker.module': S,
  'idb.readWrite': S,
  'api.webkitdirectory': S,
  'api.webkitGetAsEntry': S,
  'sqlite.init': S,
  'sqlite.fts5Unicode61': S,
  'sqlite.fts5Trigram': S,
  'sqlite.contentlessDelete': S,
  'storage.estimate': S,
  ...differing,
});

export const ENGINE_SUPPORT: Readonly<Record<ProjectName, EngineSupport>> = {
  chromium: {
    project: 'chromium',
    storageMode: 'opfs-sahpool',
    folderPickerStandIn: true,
    serviceWorker: true,
    shippedFiles: true,
    workerReadsBlobs: true,
    probe: probeResults({
      'worker.blob': E,
      'wasm.instantiate': E,
      'idb.storeDirectoryHandle': S,
      'api.showDirectoryPicker': S,
      'api.handlePermissions': S,
      'opfs.mainThread': S,
      'opfs.syncAccessHandle': S,
      'sqlite.opfsSahpool': S,
      'persist.reload': S,
      'storage.persist': S,
    }),
    probeCspViolations: ['worker-src: blob', 'script-src: wasm-eval'],
  },
  firefox: {
    project: 'firefox',
    storageMode: 'opfs-sahpool',
    folderPickerStandIn: false,
    serviceWorker: true,
    shippedFiles: true,
    workerReadsBlobs: true,
    probe: probeResults({
      'worker.blob': E,
      'wasm.instantiate': E,
      'idb.storeDirectoryHandle': S,
      'api.showDirectoryPicker': U,
      'api.handlePermissions': U,
      'opfs.mainThread': S,
      'opfs.syncAccessHandle': S,
      'sqlite.opfsSahpool': S,
      'persist.reload': S,
      'storage.persist': E,
    }),
    probeCspViolations: ['worker-src: blob', 'script-src: wasm-eval'],
  },
  webkit: {
    project: 'webkit',
    storageMode: 'memory',
    folderPickerStandIn: false,
    serviceWorker: true,
    shippedFiles: true,
    workerReadsBlobs: true,
    probe: probeResults({
      'worker.blob': E,
      'wasm.instantiate': E,
      'idb.storeDirectoryHandle': U,
      'api.showDirectoryPicker': U,
      'api.handlePermissions': U,
      'opfs.mainThread': E,
      'opfs.syncAccessHandle': E,
      'sqlite.opfsSahpool': U,
      'persist.reload': U,
      'storage.persist': S,
    }),
    probeCspViolations: ['worker-src: blob'],
  },
  'chromium-file': {
    project: 'chromium-file',
    storageMode: 'memory',
    folderPickerStandIn: false,
    serviceWorker: false,
    shippedFiles: false,
    workerReadsBlobs: true,
    probe: probeResults({
      'worker.blob': S,
      'wasm.instantiate': S,
      'idb.storeDirectoryHandle': U,
      'api.showDirectoryPicker': S,
      'api.handlePermissions': S,
      'opfs.mainThread': E,
      'opfs.syncAccessHandle': E,
      'sqlite.opfsSahpool': U,
      'persist.reload': U,
      'storage.persist': S,
    }),
    probeCspViolations: [],
  },
  'firefox-file': {
    project: 'firefox-file',
    storageMode: 'opfs-sahpool',
    folderPickerStandIn: false,
    serviceWorker: false,
    shippedFiles: false,
    workerReadsBlobs: true,
    probe: probeResults({
      'worker.blob': S,
      'wasm.instantiate': S,
      'idb.storeDirectoryHandle': S,
      'api.showDirectoryPicker': U,
      'api.handlePermissions': U,
      'opfs.mainThread': S,
      'opfs.syncAccessHandle': S,
      'sqlite.opfsSahpool': S,
      'persist.reload': S,
      'storage.persist': E,
    }),
    probeCspViolations: [],
  },
  'webkit-file': {
    project: 'webkit-file',
    storageMode: 'memory',
    folderPickerStandIn: false,
    serviceWorker: false,
    shippedFiles: false,
    workerReadsBlobs: false,
    probe: probeResults({
      'worker.blob': S,
      'wasm.instantiate': S,
      'idb.storeDirectoryHandle': U,
      'api.showDirectoryPicker': U,
      'api.handlePermissions': U,
      'opfs.mainThread': E,
      'opfs.syncAccessHandle': E,
      'sqlite.opfsSahpool': U,
      'persist.reload': U,
      'storage.persist': S,
    }),
    probeCspViolations: [],
  },
};

const isProjectName = (name: string): name is ProjectName =>
  Object.hasOwn(ENGINE_SUPPORT, name);

/** The support of the project that runs this engine from this origin. */
export function engineSupport(
  browserName: string,
  origin: Origin,
): EngineSupport {
  const project = origin === 'file' ? `${browserName}-file` : browserName;
  if (!isProjectName(project)) {
    throw new Error(`No engine support recorded for ${project}.`);
  }
  return ENGINE_SUPPORT[project];
}

/** The index outlasts the page only in the OPFS pool. */
export const keepsIndex = (support: EngineSupport): boolean =>
  support.storageMode === 'opfs-sahpool';

export const SKIP_REASON = {
  folderPickerStandIn:
    'only Chromium has the directory-handle route, and the OPFS stand-in for its dialog needs http',
  needsKeptIndex:
    'this engine keeps the index in memory (docs/browser-support.md)',
  needsMemoryIndex: 'this engine keeps the index on disk',
  needsPool: 'only engines with the OPFS pool lock a second tab out',
  shippedFiles:
    'the single-file build inlines the worker and the WASM, so no file load can fail',
  hostedPolicyOnly:
    'the single-file policy allows inline scripts, so this control applies to the hosted policy only',
  serviceWorker: 'service workers need an http origin',
  subpathServer: 'the sub-path server is http only',
  cdp: "this check reads Chromium's DevTools protocol",
  buildOutputOnce:
    'it reads the build output from disk, which no browser changes, so one project runs it',
  axeOnce:
    "axe's rules do not depend on the engine; the start screen and archive view run in every project",
  singleFileOnly:
    'it checks the single-file build; the http projects run the same flows in the other specs',
} as const;

/** The app's message when another tab holds the storage pool. */
export const STORAGE_LOCKED_TEXT = 'Exhumail is already open in another tab.';
