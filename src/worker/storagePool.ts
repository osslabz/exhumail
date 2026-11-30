import type { Sqlite3Static, SAHPoolUtil } from '@sqlite.org/sqlite-wasm';
import { describeError } from '../core/errors';

export type StorageStatus =
  | { mode: 'opfs-sahpool' }
  | { mode: 'memory'; reason: string }
  | { mode: 'locked'; reason: string };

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
    reason: describeError(error),
  };
}

export async function installStoragePool(
  sqlite3: Sqlite3Static,
): Promise<{ status: StorageStatus; pool?: SAHPoolUtil }> {
  try {
    const pool = await sqlite3.installOpfsSAHPoolVfs({
      name: STORAGE_POOL_NAME,
      // A failed init would otherwise wipe the pool: https://sqlite.org/forum/forumpost/5664cd4baee50236
      preserveOnInitFailure: true,
    });
    return { status: { mode: 'opfs-sahpool' }, pool };
  } catch (error) {
    return { status: classifyPoolFailure(error) };
  }
}
