export interface FakeDirectoryHandle extends FileSystemDirectoryHandle {
  readonly entriesCalls: Map<string, number>;
}

/** How one directory lists: `order` names every child in listing order, `failAfter` lists that many children and then fails. */
export interface FakeListing {
  order?: readonly string[];
  failAfter?: number;
}

/**
 * In-memory directory handle; `files` maps '/'-joined paths to contents.
 * Paths listed in `unreadable` fail: a file's getFile() or a directory's entries() rejects.
 * A directory lists its files before its subdirectories unless `listings`, keyed by its path, says otherwise.
 */
export function fakeDirectoryHandle(
  name: string,
  files: Record<string, string>,
  lastModified = 1_700_000_000_000,
  unreadable: readonly string[] = [],
  listings: Record<string, FakeListing> = {},
): FakeDirectoryHandle {
  const entriesCalls = new Map<string, number>();
  const build = (
    dirName: string,
    dirPath: string,
    subset: Record<string, string>,
  ) => {
    const children = new Map<string, unknown>();
    const nested = new Map<string, Record<string, string>>();
    for (const [path, content] of Object.entries(subset)) {
      const slash = path.indexOf('/');
      if (slash < 0) {
        children.set(path, {
          kind: 'file',
          name: path,
          getFile: () =>
            unreadable.includes(dirPath ? `${dirPath}/${path}` : path)
              ? Promise.reject(new Error(`cannot read ${path}`))
              : Promise.resolve(new File([content], path, { lastModified })),
        });
      } else {
        const head = path.slice(0, slash);
        nested.set(head, {
          ...nested.get(head),
          [path.slice(slash + 1)]: content,
        });
      }
    }
    for (const [childName, childFiles] of nested) {
      const childPath = dirPath ? `${dirPath}/${childName}` : childName;
      children.set(childName, build(childName, childPath, childFiles));
    }
    const { order, failAfter } = listings[dirPath] ?? {};
    if (
      order !== undefined &&
      [...order].sort().join() !== [...children.keys()].sort().join()
    ) {
      throw new Error(`order of ${dirPath} must name every child`);
    }
    const listed = (order ?? [...children.keys()]).map(
      (childName) => [childName, children.get(childName)] as const,
    );
    return {
      kind: 'directory',
      name: dirName,
      entriesCalls,
      // eslint-disable-next-line @typescript-eslint/require-await -- AsyncIterable contract, nothing to await in memory
      async *entries() {
        entriesCalls.set(dirPath, (entriesCalls.get(dirPath) ?? 0) + 1);
        if (unreadable.includes(dirPath))
          throw new Error(`cannot list ${dirPath}`);
        yield* listed.slice(0, failAfter);
        if (failAfter !== undefined) throw new Error(`cannot list ${dirPath}`);
      },
    } as unknown as FakeDirectoryHandle;
  };
  return build(name, '', files);
}
