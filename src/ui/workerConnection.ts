import * as Comlink from 'comlink';
import { ExhumailError } from '../core/errors';
import type { AppWorkerApi } from '../worker/api';

export const WORKER_STOPPED = 'Its background process stopped.';
export const WORKER_DATA_UNREADABLE =
  'Its background process sent data that could not be read.';

export class WorkerFailedError extends ExhumailError {
  // Class names are mangled in the production bundle.
  override readonly name = 'WorkerFailedError';
}

export interface WorkerConnection {
  /** Every call settles: once the worker stopped, pending and later calls reject with WorkerFailedError. */
  readonly api: Comlink.Remote<AppWorkerApi>;
  /** Stops the worker without reporting a failure. */
  terminate(): void;
}

export type ConnectWorker = (
  onFailure: (error: WorkerFailedError) => void,
) => WorkerConnection;

type RemoteCall = (...args: unknown[]) => Promise<unknown>;

/** `onFailure` runs once, for the first `error` or `messageerror`. */
export function connectWorker(
  worker: Worker,
  onFailure: (error: WorkerFailedError) => void,
): WorkerConnection {
  const remote = Comlink.wrap<AppWorkerApi>(worker);
  let failure: WorkerFailedError | undefined;
  // Comlink never settles a call whose answer does not come, so a stop rejects each pending one.
  const pending = new Set<(error: WorkerFailedError) => void>();

  const stop = (message: string): WorkerFailedError | undefined => {
    if (failure) return undefined;
    const error = new WorkerFailedError(message);
    failure = error;
    pending.forEach((reject) => reject(error));
    pending.clear();
    worker.terminate();
    return failure;
  };
  const failOn = (type: 'error' | 'messageerror', message: string) =>
    worker.addEventListener(type, () => {
      const error = stop(message);
      if (error) onFailure(error);
    });
  failOn('error', WORKER_STOPPED);
  failOn('messageerror', WORKER_DATA_UNREADABLE);

  const api = new Proxy(remote, {
    get(target, key, receiver) {
      // Comlink's root `then` is an object, so awaiting the api yields it; a wrapped `then` would never settle.
      if (typeof key === 'symbol' || key === 'then') {
        return Reflect.get(target, key, receiver) as unknown;
      }
      return async (...args: unknown[]) => {
        if (failure) throw failure;
        const call = (Reflect.get(target, key, receiver) as RemoteCall)(
          ...args,
        );
        return new Promise((resolve, reject) => {
          pending.add(reject);
          void call.then(resolve, reject).then(() => pending.delete(reject));
        });
      };
    },
  });
  return { api, terminate: () => void stop(WORKER_STOPPED) };
}
