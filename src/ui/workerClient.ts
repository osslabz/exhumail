import * as Comlink from 'comlink';
import { createAppWorker } from '#create-app-worker';
import type { AppWorkerApi } from '../worker/api';
import { readBlobOnMainThread } from './readBlobOnMainThread';

export function createWorkerClient(): Comlink.Remote<AppWorkerApi> {
  const worker = Comlink.wrap<AppWorkerApi>(createAppWorker());
  worker
    .setUpFileReads(
      new Blob([new Uint8Array(1)]),
      Comlink.proxy(readBlobOnMainThread),
    )
    // A dead worker fails every later call anyway.
    .catch(() => undefined);
  return worker;
}
