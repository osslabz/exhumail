import { createPingWorker, PING_WORKER_KIND } from '#create-probe-worker';
import { describeErrorForLog } from '../core/errors';
import type { CheckResult } from './report';
import { runCheck, UnsupportedError } from './runCheck';

const EMPTY_WASM_MODULE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
const IDB_NAME = 'exhumail-probe';
const IDB_STORE = 'probe';
const OPFS_FILE = 'exhumail-probe-main';

function checkWorker(
  create: () => Worker,
  kind: string,
  signal: AbortSignal,
): Promise<string> {
  let worker: Worker | undefined;
  return (async () => {
    try {
      worker = create();
      const started = worker;
      await new Promise<void>((resolve, reject) => {
        started.addEventListener('message', () => resolve(), { once: true });
        started.addEventListener(
          'error',
          (event) =>
            reject(new Error(event.message || 'worker failed to start')),
          { once: true },
        );
        signal.addEventListener('abort', () => reject(signal.reason as Error), {
          once: true,
        });
      });
      return kind;
    } finally {
      worker?.terminate();
    }
  })();
}

function checkBlobWorker(signal: AbortSignal): Promise<string> {
  const url = URL.createObjectURL(
    new Blob(["postMessage('ping')"], { type: 'text/javascript' }),
  );
  return checkWorker(
    () => new Worker(url),
    'classic worker from a blob URL',
    signal,
  ).finally(() => URL.revokeObjectURL(url));
}

function request<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function requireApi(present: boolean, name: string): void {
  if (!present) throw new UnsupportedError(`${name} is missing`);
}

async function opfsRoot(): Promise<FileSystemDirectoryHandle> {
  requireApi(
    typeof navigator.storage?.getDirectory === 'function',
    'navigator.storage.getDirectory',
  );
  return navigator.storage.getDirectory();
}

async function withProbeStore<T>(
  use: (store: IDBObjectStore) => Promise<T>,
): Promise<T> {
  requireApi(typeof indexedDB !== 'undefined', 'indexedDB');
  const opening = indexedDB.open(IDB_NAME, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(IDB_STORE);
  const db = await request(opening);
  try {
    const store = db.transaction(IDB_STORE, 'readwrite').objectStore(IDB_STORE);
    return await use(store);
  } finally {
    db.close();
    indexedDB.deleteDatabase(IDB_NAME);
  }
}

async function checkIdbReadWrite(): Promise<boolean> {
  return withProbeStore(async (store) => {
    await request(store.put('value', 'key'));
    return (await request(store.get('key'))) === 'value';
  });
}

async function checkIdbStoreDirectoryHandle(): Promise<string> {
  let handle: FileSystemDirectoryHandle;
  try {
    handle = await opfsRoot();
  } catch (error) {
    throw new UnsupportedError(
      `not testable: no directory handle available (OPFS unavailable: ${describeErrorForLog(error)})`,
    );
  }
  await withProbeStore((store) => request(store.put(handle, 'handle')));
  return 'OPFS root handle stored, used as stand-in for a picked directory handle';
}

async function checkOpfsMainThread(): Promise<boolean> {
  const root = await opfsRoot();
  const file = await root.getFileHandle(OPFS_FILE, { create: true });
  try {
    requireApi(
      typeof file.createWritable === 'function',
      'FileSystemFileHandle.createWritable',
    );
    const writable = await file.createWritable();
    await writable.write('probe');
    await writable.close();
    return (await (await file.getFile()).text()) === 'probe';
  } finally {
    await root.removeEntry(OPFS_FILE);
  }
}

async function checkStoragePersist(): Promise<string> {
  requireApi(
    typeof navigator.storage?.persist === 'function',
    'navigator.storage.persist',
  );
  const before = await navigator.storage.persisted();
  const granted = await navigator.storage.persist();
  return `persisted before: ${before}, persist() granted: ${granted}`;
}

async function checkStorageEstimate(): Promise<string> {
  requireApi(
    typeof navigator.storage?.estimate === 'function',
    'navigator.storage.estimate',
  );
  const { usage, quota } = await navigator.storage.estimate();
  return `usage: ${usage}, quota: ${quota}`;
}

export async function runMainThreadChecks(): Promise<CheckResult[]> {
  return [
    await runCheck('worker.module', (signal) =>
      checkWorker(createPingWorker, PING_WORKER_KIND, signal),
    ),
    await runCheck('worker.blob', checkBlobWorker),
    await runCheck('wasm.instantiate', async () => {
      requireApi(typeof WebAssembly !== 'undefined', 'WebAssembly');
      await WebAssembly.instantiate(EMPTY_WASM_MODULE);
      return true;
    }),
    await runCheck('idb.readWrite', checkIdbReadWrite),
    await runCheck('idb.storeDirectoryHandle', checkIdbStoreDirectoryHandle),
    await runCheck('api.showDirectoryPicker', () =>
      Promise.resolve('showDirectoryPicker' in window),
    ),
    await runCheck('api.handlePermissions', () =>
      Promise.resolve(
        typeof FileSystemHandle !== 'undefined' &&
          'queryPermission' in FileSystemHandle.prototype,
      ),
    ),
    await runCheck('api.webkitdirectory', () =>
      Promise.resolve('webkitdirectory' in document.createElement('input')),
    ),
    await runCheck('api.webkitGetAsEntry', () =>
      Promise.resolve(
        typeof DataTransferItem !== 'undefined' &&
          'webkitGetAsEntry' in DataTransferItem.prototype,
      ),
    ),
    await runCheck('opfs.mainThread', checkOpfsMainThread),
    await runCheck('storage.persist', checkStoragePersist),
    await runCheck('storage.estimate', checkStorageEstimate),
  ];
}
