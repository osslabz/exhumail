import { describe, expect, it, vi } from 'vitest';
import { elementAt } from '../../../src/core/indexedAccess.ts';
import { startOnce } from '../../../src/worker/startOnce.ts';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** Each call of `start` answers with the next attempt in line. */
function attempts(count: number) {
  const queue = Array.from({ length: count }, () => deferred<string>());
  let next = 0;
  const start = vi.fn(() => {
    const attempt = queue[next++];
    if (!attempt) throw new Error('no attempt left');
    return attempt.promise;
  });
  return { queue, start };
}

describe('startOnce', () => {
  it('starts once for every caller', async () => {
    const { queue, start } = attempts(1);
    const storage = startOnce(start);

    const first = storage();
    const second = storage();
    elementAt(queue, 0).resolve('pool');

    expect(start).toHaveBeenCalledOnce();
    expect(await first).toBe('pool');
    expect(await second).toBe('pool');
  });

  it('keeps a started value', async () => {
    const { queue, start } = attempts(1);
    const storage = startOnce(start);
    elementAt(queue, 0).resolve('pool');
    await storage();

    const third = storage();

    expect(start).toHaveBeenCalledOnce();
    expect(await third).toBe('pool');
  });

  it('starts again after a failed start', async () => {
    const { queue, start } = attempts(2);
    const storage = startOnce(start);
    const failure = new Error('wasm');
    elementAt(queue, 0).reject(failure);
    await expect(storage()).rejects.toBe(failure);

    const again = storage();
    elementAt(queue, 1).resolve('pool');

    expect(start).toHaveBeenCalledTimes(2);
    expect(await again).toBe('pool');
  });

  it('shares a failure with every caller of that attempt', async () => {
    const { queue, start } = attempts(2);
    const storage = startOnce(start);
    const failure = new Error('wasm');

    const first = storage();
    const second = storage();
    elementAt(queue, 0).reject(failure);
    await Promise.all([
      expect(first).rejects.toBe(failure),
      expect(second).rejects.toBe(failure),
    ]);
    const third = storage();
    elementAt(queue, 1).resolve('pool');

    expect(start).toHaveBeenCalledTimes(2);
    expect(await third).toBe('pool');
  });
});
