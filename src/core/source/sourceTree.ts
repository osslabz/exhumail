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
  skipDirectory?: (name: string) => boolean;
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
      for (const { path, file } of files) {
        const directories = path.split('/').slice(0, -1);
        if (skipDirectory && directories.some(skipDirectory)) continue;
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
