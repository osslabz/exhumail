import * as Comlink from 'comlink';
import { createAppWorker } from '#create-app-worker';
import { readBlobOnMainThread } from './readBlobOnMainThread';
import {
  connectWorker,
  type WorkerConnection,
  type WorkerFailedError,
} from './workerConnection';

export function createWorkerClient(
  onFailure: (error: WorkerFailedError) => void,
): WorkerConnection {
  const connection = connectWorker(createAppWorker(), onFailure);
  connection.api
    .setUpFileReads(
      new Blob([new Uint8Array(1)]),
      Comlink.proxy(readBlobOnMainThread),
    )
    // A dead worker fails every later call anyway.
    .catch(() => undefined);
  return connection;
}
