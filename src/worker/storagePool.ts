import type { Sqlite3Static, SAHPoolUtil } from '@sqlite.org/sqlite-wasm';
import { describeErrorForLog } from '../core/errors';

export type StorageStatus =
  | { mode: 'opfs-sahpool' }
  | { mode: 'memory'; reason: string }
  | { mode: 'locked'; reason: string };

export type StorageMode = Exclude<StorageStatus['mode'], 'locked'>;

export const STORAGE_POOL_NAME = 'exhumail-sahpool';

const LOCKED_ERROR_NAME = 'NoModificationAllowedError';

function holdsLockedError(error: unknown): boolean {
  const seen = new Set<unknown>();
  for (
    let current = error;
    current instanceof Error && !seen.has(current);
    current = current.cause
  ) {
    if (current.name === LOCKED_ERROR_NAME) return true;
    seen.add(current);
  }
  return false;
}

export function classifyPoolFailure(error: unknown): StorageStatus {
  return {
    mode: holdsLockedError(error) ? 'locked' : 'memory',
    reason: describeErrorForLog(error),
  };
}

export function poolLockName(poolName: string): string {
  return `${poolName}-lock`;
}

// A reloading page can start before the browser has stopped the old page's worker.
const POOL_LOCK_WAIT_MS = 3000;

type PoolLock =
  | { kind: 'held'; release(): void }
  | { kind: 'timed-out' }
  | { kind: 'unavailable' };

/** Held for as long as the pool is installed; the browser drops it with the worker. */
function holdPoolLock(
  poolName: string,
  locks: LockManager | undefined,
  waitMs: number,
): Promise<PoolLock> {
  if (locks === undefined) return Promise.resolve({ kind: 'unavailable' });
  return new Promise((settle) => {
    locks
      .request(
        poolLockName(poolName),
        { signal: AbortSignal.timeout(waitMs) },
        () =>
          new Promise<void>((release) => {
            settle({ kind: 'held', release: () => release() });
          }),
      )
      .catch((error: unknown) => {
        const waited =
          error instanceof DOMException &&
          ['TimeoutError', 'AbortError'].includes(error.name);
        settle({ kind: waited ? 'timed-out' : 'unavailable' });
      });
  });
}

export async function installStoragePool(
  sqlite3: Sqlite3Static,
  poolName: string,
  locks: LockManager | undefined = globalThis.navigator?.locks,
  lockWaitMs = POOL_LOCK_WAIT_MS,
): Promise<{ status: StorageStatus; pool?: SAHPoolUtil }> {
  const lock = await holdPoolLock(poolName, locks, lockWaitMs);
  if (lock.kind === 'timed-out') {
    return {
      status: {
        mode: 'locked',
        reason: `Another page held the storage lock for ${lockWaitMs} ms`,
      },
    };
  }
  try {
    const pool = await sqlite3.installOpfsSAHPoolVfs({
      name: poolName,
      // A failed init would otherwise wipe the pool: https://sqlite.org/forum/forumpost/5664cd4baee50236
      preserveOnInitFailure: true,
    });
    return { status: { mode: 'opfs-sahpool' }, pool };
  } catch (error) {
    if (lock.kind === 'held') lock.release();
    return { status: classifyPoolFailure(error) };
  }
}
