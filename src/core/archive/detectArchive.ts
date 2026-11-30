import {
  readHead,
  type SourceEntry,
  type SourceTree,
} from '../source/sourceTree';
import { buildFolderTree, folderPathOf } from './folderTree';
import type { DetectedMailbox, MailboxFormat, ScanResult } from './model';
import { isSkippedDirectory, isSkippedFile } from './skipLists';
import { SNIFF_BYTES, sniffMailboxFormat } from './sniff';

const INDEX_EXTENSION = '.tbi';
const SUMMARY_EXTENSION = '.msf';

const directoryOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);

const byPath = (a: DetectedMailbox, b: DetectedMailbox) =>
  a.path < b.path ? -1 : +(a.path > b.path);

export async function detectArchive(tree: SourceTree): Promise<ScanResult> {
  const unlistedPaths: string[] = [];
  const entries: SourceEntry[] = [];
  for await (const entry of tree.entries({
    skipDirectory: isSkippedDirectory,
    onUnreadableDirectory: (path) => unlistedPaths.push(path),
  })) {
    entries.push(entry);
  }
  const paths = new Set(entries.map((entry) => entry.path));

  let skippedByExtension = 0;
  let sniffed = 0;
  let unreadable = unlistedPaths.length;
  const unreadablePaths: string[] = [];
  const found: { entry: SourceEntry; format: MailboxFormat }[] = [];
  const indexDirectories = new Set<string>();

  for (const entry of entries) {
    if (isSkippedFile(entry.path.slice(entry.path.lastIndexOf('/') + 1))) {
      skippedByExtension++;
      if (entry.path.toLowerCase().endsWith(INDEX_EXTENSION)) {
        indexDirectories.add(directoryOf(entry.path));
      }
      continue;
    }
    try {
      // size comes from the blob: a deferred getFile() failure reports 0 on the entry
      const blob = await entry.blob();
      if (blob.size === 0) {
        if (paths.has(entry.path + SUMMARY_EXTENSION)) {
          found.push({ entry, format: 'mbox' });
        }
        continue;
      }
      const format = sniffMailboxFormat(await readHead(blob, SNIFF_BYTES));
      sniffed++;
      if (format) found.push({ entry, format });
    } catch {
      unreadable++;
      unreadablePaths.push(entry.path);
    }
  }

  const mailboxes = found
    .map(({ entry, format }) => ({
      path: entry.path,
      format,
      size: entry.size,
      lastModified: entry.lastModified,
      folderPath: folderPathOf(entry.path, format),
    }))
    .sort(byPath);

  const tbbDirectories = new Set(
    mailboxes
      .filter((mailbox) => mailbox.format === 'tbb')
      .map((mailbox) => directoryOf(mailbox.path)),
  );
  const indexOnlyFolders = [...indexDirectories].filter(
    (directory) => !tbbDirectories.has(directory),
  ).length;

  return {
    rootName: tree.rootName,
    mailboxes,
    tree: buildFolderTree(tree.rootName, mailboxes),
    counts: {
      files: entries.length,
      skippedByExtension,
      sniffed,
      unreadable,
      mailboxes: mailboxes.length,
      mailboxBytes: mailboxes.reduce((sum, mailbox) => sum + mailbox.size, 0),
      indexOnlyFolders,
    },
    unreadablePaths: unreadablePaths.sort(),
    unlistedPaths: unlistedPaths.sort(),
  };
}
