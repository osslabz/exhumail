import type { SAHPoolUtil, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { describe, expect, it, vi } from 'vitest';
import {
  installStoragePool,
  STORAGE_POOL_NAME,
} from '../../../src/worker/storagePool.ts';

const pool = { name: 'pool' } as unknown as SAHPoolUtil;

const sqliteWith = (install: () => Promise<SAHPoolUtil>) => {
  const installOpfsSAHPoolVfs = vi.fn(install);
  return {
    sqlite3: { installOpfsSAHPoolVfs } as unknown as Sqlite3Static,
    installOpfsSAHPoolVfs,
  };
};

type LockCallback = () => Promise<void>;

// Grants the lock at once and keeps it until the callback's promise settles.
function grantingLocks(onGranted: () => void = () => undefined) {
  const state = { names: [] as string[], released: 0 };
  const locks = {
    request: async (
      name: string,
      _options: unknown,
      callback: LockCallback,
    ) => {
      state.names.push(name);
      onGranted();
      await callback();
      state.released += 1;
    },
  } as unknown as LockManager;
  return { state, locks };
}

const rejectingLocks = (error: DOMException) =>
  ({ request: () => Promise.reject(error) }) as unknown as LockManager;

describe('installStoragePool lock', () => {
  it('holds the pool lock while the pool is installed', async () => {
    const { state, locks } = grantingLocks();

    const result = await installStoragePool(
      sqliteWith(() => Promise.resolve(pool)).sqlite3,
      STORAGE_POOL_NAME,
      locks,
    );

    expect(result).toEqual({ status: { mode: 'opfs-sahpool' }, pool });
    expect(state.names).toEqual(['exhumail-sahpool-lock']);
    expect(state.released).toBe(0);
  });

  it('has the lock before it installs the pool', async () => {
    const order: string[] = [];
    const { locks } = grantingLocks(() => order.push('lock'));
    const { sqlite3 } = sqliteWith(() => {
      order.push('install');
      return Promise.resolve(pool);
    });

    await installStoragePool(sqlite3, STORAGE_POOL_NAME, locks);

    expect(order).toEqual(['lock', 'install']);
  });

  it('reports locked without installing when the wait times out', async () => {
    const { sqlite3, installOpfsSAHPoolVfs } = sqliteWith(() =>
      Promise.resolve(pool),
    );

    const result = await installStoragePool(
      sqlite3,
      STORAGE_POOL_NAME,
      rejectingLocks(new DOMException('timed out', 'TimeoutError')),
      50,
    );

    expect(result.status).toEqual({
      mode: 'locked',
      reason: 'Another page held the storage lock for 50 ms',
    });
    expect(installOpfsSAHPoolVfs).not.toHaveBeenCalled();
  });

  it('gives the lock up when the pool cannot be installed', async () => {
    const { state, locks } = grantingLocks();
    const { sqlite3 } = sqliteWith(() =>
      Promise.reject(new Error('Missing required OPFS APIs.')),
    );

    const result = await installStoragePool(sqlite3, STORAGE_POOL_NAME, locks);

    expect(result.status.mode).toBe('memory');
    expect(state.released).toBe(1);
  });

  it('installs without a lock where the browser has none', async () => {
    const result = await installStoragePool(
      sqliteWith(() => Promise.resolve(pool)).sqlite3,
      STORAGE_POOL_NAME,
      undefined,
    );

    expect(result.status).toEqual({ mode: 'opfs-sahpool' });
  });

  it('installs when the lock manager refuses the request', async () => {
    const result = await installStoragePool(
      sqliteWith(() => Promise.resolve(pool)).sqlite3,
      STORAGE_POOL_NAME,
      rejectingLocks(new DOMException('opaque', 'SecurityError')),
    );

    expect(result.status).toEqual({ mode: 'opfs-sahpool' });
  });

  it('still reports a pool held without the lock as locked', async () => {
    const { locks } = grantingLocks();
    const { sqlite3 } = sqliteWith(() =>
      Promise.reject(new DOMException('held', 'NoModificationAllowedError')),
    );

    const result = await installStoragePool(sqlite3, STORAGE_POOL_NAME, locks);

    expect(result.status.mode).toBe('locked');
  });

  it('names the pool and its lock after the pool it installs', async () => {
    const { state, locks } = grantingLocks();
    const { sqlite3, installOpfsSAHPoolVfs } = sqliteWith(() =>
      Promise.resolve(pool),
    );

    await installStoragePool(sqlite3, 'exhumail-probe-sahpool', locks);

    expect(state.names).toEqual(['exhumail-probe-sahpool-lock']);
    expect(installOpfsSAHPoolVfs).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'exhumail-probe-sahpool' }),
    );
  });
});
