import { describe, expect, it } from 'vitest';
import { runCheck, UnsupportedError } from '../../../src/probe/runCheck';

describe('runCheck', () => {
  it('reports true as supported', async () => {
    expect(
      await runCheck('worker.module', () => Promise.resolve(true)),
    ).toMatchObject({
      id: 'worker.module',
      status: 'supported',
    });
  });

  it('reports a string as supported with that detail', async () => {
    expect(
      await runCheck('sqlite.init', () => Promise.resolve('3.54.1')),
    ).toEqual({
      id: 'sqlite.init',
      status: 'supported',
      detail: '3.54.1',
    });
  });

  it('reports false as unsupported', async () => {
    expect(
      await runCheck('api.showDirectoryPicker', () => Promise.resolve(false)),
    ).toMatchObject({ status: 'unsupported' });
  });

  it('reports a throw as error with name and message', async () => {
    const result = await runCheck('idb.readWrite', () =>
      Promise.reject(new TypeError('x')),
    );
    expect(result).toEqual({
      id: 'idb.readWrite',
      status: 'error',
      detail: 'TypeError: x',
    });
  });

  it('reports a check that never settles as a timeout', async () => {
    const result = await runCheck(
      'opfs.mainThread',
      () => new Promise(() => {}),
      50,
    );
    expect(result).toEqual({
      id: 'opfs.mainThread',
      status: 'error',
      detail: 'timeout after 50 ms',
    });
  });

  it('reports a synchronous throw as error', async () => {
    const result = await runCheck('storage.persist', () => {
      throw new RangeError('sync');
    });
    expect(result).toMatchObject({
      status: 'error',
      detail: 'RangeError: sync',
    });
  });

  it('reports an UnsupportedError as unsupported with its message', async () => {
    const result = await runCheck('api.webkitGetAsEntry', () =>
      Promise.reject(new UnsupportedError('DataTransferItem is missing')),
    );
    expect(result).toEqual({
      id: 'api.webkitGetAsEntry',
      status: 'unsupported',
      detail: 'DataTransferItem is missing',
    });
  });

  it('aborts the signal handed to a check that times out', async () => {
    let signal: AbortSignal | undefined;
    await runCheck(
      'worker.module',
      (received) => {
        signal = received;
        return new Promise(() => {});
      },
      20,
    );
    expect(signal?.aborted).toBe(true);
  });

  it('leaves the signal alone when the check settles in time', async () => {
    let signal: AbortSignal | undefined;
    await runCheck('worker.module', (received) => {
      signal = received;
      return Promise.resolve(true);
    });
    expect(signal?.aborted).toBe(false);
  });
});
