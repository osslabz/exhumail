import type {
  SourceEntry,
  SourceTree,
  SourceTreeOptions,
} from '../../core/source/sourceTree.ts';

// A failing getFile() is deferred to blob() so the scan counts the file as unreadable and the walk goes on.
async function fileEntry(
  path: string,
  handle: FileSystemFileHandle,
): Promise<SourceEntry> {
  try {
    const file = await handle.getFile();
    return {
      path,
      size: file.size,
      lastModified: file.lastModified,
      // A new snapshot per read: the walk's one goes stale when the file changes afterwards.
      blob: () => handle.getFile(),
    };
  } catch (error) {
    return {
      path,
      size: 0,
      lastModified: 0,
      blob: () =>
        Promise.reject(
          error instanceof Error ? error : new Error(String(error)),
        ),
    };
  }
}

export function directorySourceTree(
  handle: FileSystemDirectoryHandle,
): SourceTree {
  async function* walk(
    directory: FileSystemDirectoryHandle,
    prefix: string,
    options: SourceTreeOptions,
  ): AsyncGenerator<SourceEntry> {
    const children = new Map<
      string,
      FileSystemDirectoryHandle | FileSystemFileHandle
    >();
    let listingError: unknown;
    try {
      for await (const [name, child] of directory.entries()) {
        children.set(name, child);
      }
    } catch (error) {
      // A gone or unreadable root is not a skippable subfolder.
      if (prefix === '') throw error;
      listingError = error;
    }
    const names: ReadonlySet<string> = new Set(children.keys());
    for (const [name, child] of children) {
      const path = prefix + name;
      if (child.kind === 'directory') {
        if (options.skipDirectory?.(name, names)) continue;
        yield* walk(child, `${path}/`, options);
      } else {
        yield await fileEntry(path, child);
      }
    }
    if (listingError !== undefined) {
      options.onUnreadableDirectory?.(prefix.slice(0, -1), listingError);
    }
  }

  return {
    rootName: handle.name,
    entries: (options = {}) => walk(handle, '', options),
  };
}
