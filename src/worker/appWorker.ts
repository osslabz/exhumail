import * as Comlink from 'comlink';
import { runFtsSelfTest } from '../core/search/ftsSelfTest';
import type { AppSelfTestReport, AppWorkerApi } from './api';
import { initSqliteModule } from '../core/search/sqliteModule';
import { openDatabase } from './openDatabase';

const DATABASE_FILE = '/exhumail.sqlite3';

const api: AppWorkerApi = {
  async selfTest(): Promise<AppSelfTestReport> {
    const sqlite3 = await initSqliteModule();
    const { db, storage, fallbackReason } = await openDatabase(
      sqlite3,
      DATABASE_FILE,
    );
    try {
      return {
        storage,
        fallbackReason,
        fts: runFtsSelfTest(db, sqlite3.version.libVersion),
      };
    } finally {
      db.close();
    }
  },
};

Comlink.expose(api);
