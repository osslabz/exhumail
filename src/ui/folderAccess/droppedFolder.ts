import { isSkippedDirectory } from '../../core/archive/skipLists';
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
  const unreadableDirectories: string[] = [];
  await collectFiles(root as FileSystemDirectoryEntry, '', {
    files,
    unreadableDirectories,
  });
  return { rootName: root.name, files, unreadableDirectories };
}

interface Collected {
  files: PickedFile[];
  unreadableDirectories: string[];
}

async function collectFiles(
  directory: FileSystemDirectoryEntry,
  prefix: string,
  into: Collected,
): Promise<void> {
  let children: FileSystemEntry[];
  try {
    children = await readAllEntries(directory);
  } catch (error) {
    // A gone or unreadable root is not a skippable subfolder.
    if (prefix === '') throw error;
    into.unreadableDirectories.push(prefix.slice(0, -1));
    return;
  }
  const names: ReadonlySet<string> = new Set(
    children.map((child) => child.name),
  );
  for (const child of children) {
    const path = prefix + child.name;
    if (child.isDirectory) {
      if (isSkippedDirectory(child.name, names)) continue;
      await collectFiles(child as FileSystemDirectoryEntry, `${path}/`, into);
    } else {
      into.files.push({
        path,
        file: await fileOf(child as FileSystemFileEntry),
      });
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

// An unreadable file stays in the list so the scan counts it.
function fileOf(entry: FileSystemFileEntry): Promise<File | null> {
  return new Promise((resolve) => {
    entry.file(resolve, () => {
      resolve(null);
    });
  });
}
