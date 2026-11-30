import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  listSourceTree,
  type ListedFile,
  type SourceTree,
} from '../../../src/core/source/sourceTree.ts';

async function listFiles(root: string, relative = ''): Promise<ListedFile[]> {
  const files: ListedFile[] = [];
  const names = await readdir(join(root, relative));
  for (const name of names) {
    const path = relative ? `${relative}/${name}` : name;
    const absolute = join(root, path);
    const info = await stat(absolute);
    if (info.isDirectory()) {
      files.push(...(await listFiles(root, path)));
    } else {
      files.push({
        path,
        file: new File([await readFile(absolute)], name, {
          lastModified: info.mtimeMs,
        }),
      });
    }
  }
  return files;
}

export async function nodeSourceTree(dir: string): Promise<SourceTree> {
  return listSourceTree(basename(dir), await listFiles(dir));
}
