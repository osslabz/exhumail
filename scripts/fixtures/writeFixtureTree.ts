import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Relative path to bytes. Files only, since git keeps no empty directories. */
export type FixtureTree = ReadonlyMap<string, Uint8Array>;

export function writeFixtureTree(targetDir: string, tree: FixtureTree): void {
  rmSync(targetDir, { recursive: true, force: true });
  for (const [path, bytes] of tree) {
    const file = join(targetDir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
}
