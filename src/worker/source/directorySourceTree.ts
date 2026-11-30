import type {
  SourceEntry,
  SourceTree,
  SourceTreeOptions,
} from '../../core/source/sourceTree.ts';

export function directorySourceTree(
  handle: FileSystemDirectoryHandle,
): SourceTree {
  async function* walk(
    directory: FileSystemDirectoryHandle,
    prefix: string,
    { skipDirectory }: SourceTreeOptions,
  ): AsyncGenerator<SourceEntry> {
    for await (const [name, child] of directory.entries()) {
      const path = prefix + name;
      if (child.kind === 'directory') {
        if (skipDirectory?.(name)) continue;
        yield* walk(child, `${path}/`, {
          skipDirectory,
        });
      } else {
        const file = await child.getFile();
        yield {
          path,
          size: file.size,
          lastModified: file.lastModified,
          blob: () => Promise.resolve(file),
        };
      }
    }
  }

  return {
    rootName: handle.name,
    entries: (options = {}) => walk(handle, '', options),
  };
}
