import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import * as Comlink from 'comlink';
import { runFtsSelfTest, type FtsSelfTestResult } from './ftsSelfTest';
import { initSqliteModule } from '../worker/sqliteModule';
import { openDatabase, type OpenedDatabase } from './openDatabase';
import type { CheckResult } from './report';
import { runCheck, UnsupportedError } from './runCheck';

const DATABASE_FILE = '/exhumail-probe.sqlite3';
const MARKER_KEY = 'exhumail-probe-marker';
const SQLITE_TIMEOUT_MS = 15000;

export interface ProbeWorkerResult {
  checks: CheckResult[];
  sqliteVersion: string | null;
}

export interface ProbeWorkerApi {
  runWorkerChecks(phase: 1 | 2): Promise<ProbeWorkerResult>;
}

// The DOM lib omits the worker-only sync access handle.
interface SyncAccessHandle {
  write(data: Uint8Array, options: { at: number }): number;
  getSize(): number;
  close(): void;
}
type SyncCapableFileHandle = FileSystemFileHandle & {
  createSyncAccessHandle(): Promise<SyncAccessHandle>;
};

async function checkSyncAccessHandle(): Promise<string> {
  const root = await navigator.storage.getDirectory();
  const file = (await root.getFileHandle('exhumail-probe-sync', {
    create: true,
  })) as SyncCapableFileHandle;
  const handle = await file.createSyncAccessHandle();
  try {
    handle.write(new Uint8Array([1, 2, 3]), { at: 0 });
    return `wrote ${handle.getSize()} bytes`;
  } finally {
    handle.close();
    await root.removeEntry('exhumail-probe-sync');
  }
}

function writeMarker(opened: OpenedDatabase): void {
  opened.db.exec(
    'CREATE TABLE IF NOT EXISTS marker (key TEXT PRIMARY KEY, value TEXT)',
  );
  opened.db.exec({
    sql: 'INSERT OR REPLACE INTO marker (key, value) VALUES (?, ?)',
    bind: [MARKER_KEY, `written ${new Date().toISOString()}`],
  });
}

function readMarker(opened: OpenedDatabase): string | undefined {
  const tables = opened.db.selectValue(
    "SELECT count(*) FROM sqlite_master WHERE name = 'marker'",
  );
  if (tables === 0) return undefined;
  return opened.db.selectValue('SELECT value FROM marker WHERE key = ?', [
    MARKER_KEY,
  ]) as string | undefined;
}

async function runWorkerChecks(phase: 1 | 2): Promise<ProbeWorkerResult> {
  const checks: CheckResult[] = [];
  let sqlite3: Sqlite3Static | undefined;
  let opened: Promise<OpenedDatabase> | undefined;

  const initializedSqlite = (): Sqlite3Static => {
    if (!sqlite3) throw new Error('sqlite.init did not succeed');
    return sqlite3;
  };
  const openOnce = (): Promise<OpenedDatabase> => {
    const initialized = initializedSqlite();
    opened ??= openDatabase(initialized, DATABASE_FILE);
    return opened;
  };
  let ftsResult: FtsSelfTestResult | undefined;
  const fts = async (): Promise<FtsSelfTestResult> => {
    const { db } = await openOnce();
    ftsResult ??= runFtsSelfTest(db, initializedSqlite().version.libVersion);
    return ftsResult;
  };

  checks.push(await runCheck('opfs.syncAccessHandle', checkSyncAccessHandle));
  checks.push(
    await runCheck(
      'sqlite.init',
      async () => {
        sqlite3 = await initSqliteModule();
        return sqlite3.version.libVersion;
      },
      SQLITE_TIMEOUT_MS,
    ),
  );
  checks.push(
    await runCheck(
      'sqlite.opfsSahpool',
      async () => {
        const { storage, fallbackReason } = await openOnce();
        if (storage !== 'opfs-sahpool') {
          throw new UnsupportedError(
            `fell back to ${storage}: ${fallbackReason}`,
          );
        }
        return `storage=${storage}`;
      },
      SQLITE_TIMEOUT_MS,
    ),
  );
  checks.push(
    await runCheck('sqlite.fts5Unicode61', async () => (await fts()).unicode61),
    await runCheck('sqlite.fts5Trigram', async () => (await fts()).trigram),
    await runCheck(
      'sqlite.contentlessDelete',
      async () => (await fts()).contentlessDelete,
    ),
  );

  const persistence = await runCheck('persist.reload', async () => {
    const database = await openOnce();
    if (phase === 1) {
      writeMarker(database);
      return false;
    }
    if (database.storage !== 'opfs-sahpool') {
      throw new UnsupportedError('phase 2: storage fell back to memory');
    }
    const marker = readMarker(database);
    if (marker === undefined) {
      throw new UnsupportedError('phase 2: marker missing after reload');
    }
    return marker;
  });
  checks.push(
    phase === 1 && persistence.status === 'unsupported'
      ? { ...persistence, detail: 'phase 1' }
      : persistence,
  );

  if (opened) (await opened.catch(() => undefined))?.db.close();
  return { checks, sqliteVersion: sqlite3?.version.libVersion ?? null };
}

const api: ProbeWorkerApi = { runWorkerChecks };

Comlink.expose(api);
