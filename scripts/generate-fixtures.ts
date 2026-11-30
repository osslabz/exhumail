import { join } from 'node:path';
import { FIXTURE_SETS } from './fixtures/archiveTrees.ts';
import { writeFixtureTree } from './fixtures/writeFixtureTree.ts';

const FIXTURES_DIR = join(import.meta.dirname, '../fixtures');

for (const [key, tree] of Object.entries(FIXTURE_SETS)) {
  writeFixtureTree(join(FIXTURES_DIR, key), tree);
}
