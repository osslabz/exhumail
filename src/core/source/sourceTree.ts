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
  file: ByteSource & { readonly lastModified: number };
}

export function listSourceTree(
  rootName: string,
  files: readonly ListedFile[],
): SourceTree {
  return {
    rootName,
    // eslint-disable-next-line @typescript-eslint/require-await -- AsyncIterable contract, nothing to await in memory
    async *entries({ skipDirectory } = {}) {
      for (const { path, file } of files) {
        const directories = path.split('/').slice(0, -1);
        if (skipDirectory && directories.some(skipDirectory)) continue;
        yield {
          path,
          size: file.size,
          lastModified: file.lastModified,
          blob: () => Promise.resolve(file),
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
