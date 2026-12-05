/** Structural subset of `Blob`, so readers never name a DOM type. */
export interface ByteSource {
  readonly size: number;
  slice(start?: number, end?: number): ByteSource;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface SourceEntry {
  readonly path: string;
  readonly size: number;
  readonly lastModified: number;
  blob(): Promise<ByteSource>;
}

export interface SourceTreeOptions {
  /** `siblingNames` holds the names of every file and directory beside the directory. */
  skipDirectory?: (name: string, siblingNames: ReadonlySet<string>) => boolean;
  onUnreadableDirectory?: (path: string, error: unknown) => void;
}

export interface SourceTree {
  readonly rootName: string;
  entries(options?: SourceTreeOptions): AsyncIterable<SourceEntry>;
}

export interface ListedFile {
  path: string;
  /** `null` for a file the browser could not read. */
  file: (ByteSource & { readonly lastModified: number }) | null;
}

/** The names listed in each directory, keyed by the directory's path ('' for the root). */
function namesByDirectory(
  paths: readonly string[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const names = new Map<string, Set<string>>();
  for (const path of paths) {
    const segments = path.split('/');
    segments.forEach((name, depth) => {
      const directory = segments.slice(0, depth).join('/');
      const listed = names.get(directory) ?? new Set<string>();
      names.set(directory, listed.add(name));
    });
  }
  return names;
}

export function listSourceTree(
  rootName: string,
  files: readonly ListedFile[],
  unreadableDirectories: readonly string[] = [],
): SourceTree {
  return {
    rootName,
    // eslint-disable-next-line @typescript-eslint/require-await -- AsyncIterable contract, nothing to await in memory
    async *entries({ skipDirectory, onUnreadableDirectory } = {}) {
      for (const path of unreadableDirectories) {
        onUnreadableDirectory?.(path, new Error('Directory could not be read'));
      }
      const names = namesByDirectory([
        ...files.map((file) => file.path),
        ...unreadableDirectories,
      ]);
      const namesIn = (directory: string) => {
        const listed = names.get(directory);
        if (!listed) {
          throw new Error(`The names in directory "${directory}" are missing.`);
        }
        return listed;
      };
      const isBelowSkippedDirectory = (path: string) => {
        const directories = path.split('/').slice(0, -1);
        return directories.some((name, depth) =>
          skipDirectory?.(name, namesIn(directories.slice(0, depth).join('/'))),
        );
      };
      for (const { path, file } of files) {
        if (isBelowSkippedDirectory(path)) continue;
        yield file
          ? {
              path,
              size: file.size,
              lastModified: file.lastModified,
              blob: () => Promise.resolve(file),
            }
          : {
              path,
              size: 0,
              lastModified: 0,
              blob: () => Promise.reject(new Error('File could not be read')),
            };
      }
    },
  };
}

export async function readHead(
  source: ByteSource,
  length: number,
): Promise<Uint8Array> {
  return new Uint8Array(await source.slice(0, length).arrayBuffer());
}
