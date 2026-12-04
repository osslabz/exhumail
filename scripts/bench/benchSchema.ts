import type { Database } from '@sqlite.org/sqlite-wasm';
import { prepareSchema } from '../../src/core/index/schema.ts';

/** Creates the schema in the bench's fresh database; an outdated index would time stale rows. */
export function prepareBenchSchema(db: Database): void {
  if (prepareSchema(db) === 'outdated') {
    throw new Error('The bench database holds an outdated index');
  }
}
