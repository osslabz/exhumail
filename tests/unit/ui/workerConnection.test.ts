import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import * as Comlink from 'comlink';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  connectWorker,
  WORKER_DATA_UNREADABLE,
  WORKER_STOPPED,
  WorkerFailedError,
} from '../../../src/ui/workerConnection.ts';
import type { AppWorkerApi } from '../../../src/worker/api.ts';

/** A Worker whose other end is `api` exposed through Comlink on a MessageChannel; without `api` nothing answers. */
class FakeWorker extends EventTarget implements Worker {
  onmessage = null;
  onmessageerror = null;
  onerror = null;
  readonly posted: unknown[] = [];
  terminated = false;
  private readonly channel = new MessageChannel();

  constructor(api?: Partial<AppWorkerApi>) {
    super();
    const { port1, port2 } = this.channel;
    if (api) Comlink.expose(api, port2);
    port1.addEventListener('message', ({ data }: MessageEvent<unknown>) =>
      this.dispatchEvent(new MessageEvent('message', { data })),
    );
    port1.start();
  }

  postMessage(
    message: unknown,
    transfer?: Transferable[] | StructuredSerializeOptions,
  ): void {
    this.posted.push(message);
    this.channel.port1.postMessage(
      message,
      Array.isArray(transfer) ? transfer : (transfer?.transfer ?? []),
    );
  }

  terminate(): void {
    this.terminated = true;
    this.channel.port1.close();
    this.channel.port2.close();
  }

  emit(type: 'error' | 'messageerror'): void {
    this.dispatchEvent(new Event(type));
  }
}

const never = <T>() => new Promise<T>(() => undefined);

// A context made after this flag gets V8's `gc`, so a test can show what the connection lets go of.
setFlagsFromString('--expose-gc');
const collectGarbage = runInNewContext('gc') as () => void;

describe('connectWorker', () => {
  const workers: FakeWorker[] = [];

  function connected(api?: Partial<AppWorkerApi>) {
    const worker = new FakeWorker(api);
    workers.push(worker);
    const failures: WorkerFailedError[] = [];
    const connection = connectWorker(worker, (error) => failures.push(error));
    return { worker, connection, failures };
  }

  afterEach(() => {
    workers.splice(0).forEach((worker) => worker.terminate());
  });

  it('passes calls through to the worker', async () => {
    const { connection } = connected({
      initStorage: () => Promise.resolve({ mode: 'opfs-sahpool' }),
    });

    await expect(connection.api.initStorage()).resolves.toEqual({
      mode: 'opfs-sahpool',
    });
  });

  it('lets go of what settled calls answered', async () => {
    const { connection } = connected({
      getRawMessage: () =>
        Promise.resolve({
          kind: 'loaded',
          text: 'mail',
          size: 4,
          truncated: false,
        }),
    });
    const answered = async () =>
      new WeakRef(await connection.api.getRawMessage('mail', 1));

    const answers = [await answered(), await answered()];
    await new Promise((resolve) => setImmediate(resolve));
    collectGarbage();

    expect(answers.map((answer) => answer.deref())).toEqual([
      undefined,
      undefined,
    ]);
  });

  it('rejects every pending call when the worker reports an error', async () => {
    const reached: string[] = [];
    const pendingAt = (name: string) => () => {
      reached.push(name);
      return never<never>();
    };
    const { worker, connection, failures } = connected({
      scanFolder: pendingAt('scanFolder'),
      startIndex: pendingAt('startIndex'),
      search: pendingAt('search'),
    });

    const calls = [
      connection.api.scanFolder(
        { kind: 'files', rootName: 'mail', files: [] },
        'mail',
      ),
      connection.api.startIndex(
        { indexInMemoryConfirmed: false },
        Comlink.proxy(() => {}),
      ),
      connection.api.search('mail', {
        query: '',
        sort: 'newest',
        offset: 0,
        limit: 1,
        includeDeleted: false,
        timeZone: 'UTC',
      }),
    ];
    await vi.waitFor(() => expect(reached).toHaveLength(calls.length));
    worker.emit('error');

    for (const call of calls) {
      await expect(call).rejects.toThrow(WorkerFailedError);
      await expect(call).rejects.toThrow(WORKER_STOPPED);
    }
    expect(failures).toHaveLength(1);
    expect(failures[0]?.message).toBe(WORKER_STOPPED);
    expect(worker.terminated).toBe(true);
  });

  it('rejects calls to a worker that never answered', async () => {
    const { worker, connection } = connected();

    const starting = connection.api.initStorage();
    worker.emit('error');

    await expect(starting).rejects.toThrow(WORKER_STOPPED);
  });

  it("rejects pending calls when the worker's data cannot be read", async () => {
    const { worker, connection, failures } = connected({
      initStorage: never,
    });

    const starting = connection.api.initStorage();
    worker.emit('messageerror');

    await expect(starting).rejects.toThrow(WORKER_DATA_UNREADABLE);
    expect(failures[0]?.message).toBe(WORKER_DATA_UNREADABLE);
  });

  it('fails later calls at once', async () => {
    const { worker, connection } = connected({ initStorage: never });
    worker.emit('error');
    const postedBefore = worker.posted.length;

    await expect(connection.api.initStorage()).rejects.toThrow(
      WorkerFailedError,
    );
    expect(worker.posted).toHaveLength(postedBefore);
  });

  it('reports the first failure once', () => {
    const { worker, failures } = connected();

    worker.emit('error');
    worker.emit('messageerror');
    worker.emit('error');

    expect(failures).toHaveLength(1);
    expect(failures[0]?.message).toBe(WORKER_STOPPED);
  });

  it('terminates without reporting a failure', async () => {
    const { worker, connection, failures } = connected({
      initStorage: never,
    });

    const starting = connection.api.initStorage();
    connection.terminate();

    await expect(starting).rejects.toThrow(WORKER_STOPPED);
    expect(worker.terminated).toBe(true);
    expect(failures).toEqual([]);
    worker.emit('error');
    expect(failures).toEqual([]);
  });

  it('reports a failure with no call pending quietly', () => {
    const { worker, failures } = connected();

    worker.emit('error');

    expect(failures).toHaveLength(1);
  });

  it('hands out an api that is not a thenable', async () => {
    const { connection } = connected();

    expect(await Promise.resolve(connection.api)).toBe(connection.api);
  });

  it('names the error so logs can tell it apart', () => {
    expect(new WorkerFailedError(WORKER_STOPPED).name).toBe(
      'WorkerFailedError',
    );
  });
});
