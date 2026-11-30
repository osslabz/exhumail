import AppWorker from '../worker/appWorker.ts?worker&inline';

export function createAppWorker(): Worker {
  return new AppWorker();
}
