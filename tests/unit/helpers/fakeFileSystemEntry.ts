export type FakeTree = { [name: string]: string | FakeTree };

/** Serves `readEntries` in batches of `batchSize`, then an empty batch. */
export function fakeDirectoryEntry(
  name: string,
  children: FakeTree,
  batchSize = 100,
): FileSystemDirectoryEntry {
  const entries = Object.entries(children).map(([childName, child]) =>
    typeof child === 'string'
      ? fakeFileEntry(childName, child)
      : fakeDirectoryEntry(childName, child, batchSize),
  );
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader() {
      let offset = 0;
      return {
        readEntries(success: FileSystemEntriesCallback) {
          const batch = entries.slice(offset, offset + batchSize);
          offset += batch.length;
          success(batch);
        },
      };
    },
  } as unknown as FileSystemDirectoryEntry;
}

export function fakeFileEntry(
  name: string,
  content: string,
): FileSystemFileEntry {
  return {
    isFile: true,
    isDirectory: false,
    name,
    file(success: FileCallback) {
      success(new File([content], name));
    },
  } as unknown as FileSystemFileEntry;
}
