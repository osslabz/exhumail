import type { PickedFile, PickedFolder } from '../../worker/api';

/** Must run synchronously in the `drop` handler: the items are unreadable after its first `await`. */
export function entriesFromDrop(
  items: DataTransferItemList,
): FileSystemEntry[] {
  return Array.from(items, (item) => item.webkitGetAsEntry()).filter(
    (entry) => entry !== null,
  );
}

export async function readDroppedFolder(
  entries: readonly FileSystemEntry[],
): Promise<PickedFolder | null> {
  const [root] = entries;
  if (entries.length !== 1 || !root?.isDirectory) return null;
  const files: PickedFile[] = [];
  await collectFiles(root as FileSystemDirectoryEntry, '', files);
  return { rootName: root.name, files };
}

async function collectFiles(
  directory: FileSystemDirectoryEntry,
  prefix: string,
  into: PickedFile[],
): Promise<void> {
  for (const child of await readAllEntries(directory)) {
    const path = prefix + child.name;
    if (child.isDirectory) {
      await collectFiles(child as FileSystemDirectoryEntry, `${path}/`, into);
    } else {
      into.push({ path, file: await fileOf(child as FileSystemFileEntry) });
    }
  }
}

async function readAllEntries(
  directory: FileSystemDirectoryEntry,
): Promise<FileSystemEntry[]> {
  const reader = directory.createReader();
  const all: FileSystemEntry[] = [];
  // Chromium returns at most 100 entries per call; an empty batch ends the listing.
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

function fileOf(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    entry.file(resolve, reject);
  });
}
