import * as Comlink from 'comlink';
import { createAppWorker } from '#create-app-worker';
import type { AppWorkerApi } from '../worker/api';

export function createWorkerClient(): Comlink.Remote<AppWorkerApi> {
  return Comlink.wrap<AppWorkerApi>(createAppWorker());
}
