import { MAILBOX_FORMATS } from '../readers/mailboxFormats';
import {
  readHead,
  type SourceEntry,
  type SourceTree,
} from '../source/sourceTree';
import { buildFolderTree, folderPathOf } from './folderTree';
import type { DetectedMailbox, MailboxFormat, ScanResult } from './model';
import { isSkippedDirectory, isSkippedFile } from './skipLists';
import { SNIFF_BYTES, sniffMailboxFormat } from './sniff';

const FORMATS = Object.keys(MAILBOX_FORMATS) as MailboxFormat[];

const directoryOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);

const byPath = (a: DetectedMailbox, b: DetectedMailbox) =>
  a.path < b.path ? -1 : +(a.path > b.path);

/** The format whose summary file sits beside `path`, which makes a zero-length file there an empty mailbox. */
function summarizedFormat(
  path: string,
  paths: ReadonlySet<string>,
): MailboxFormat | undefined {
  return FORMATS.find((format) => {
    const suffix = MAILBOX_FORMATS[format].summarySuffix;
    return suffix !== undefined && paths.has(path + suffix);
  });
}

function countIndexOnlyFolders(
  paths: ReadonlySet<string>,
  mailboxes: readonly DetectedMailbox[],
): number {
  let count = 0;
  for (const format of FORMATS) {
    const suffix = MAILBOX_FORMATS[format].folderIndexSuffix?.toLowerCase();
    if (suffix === undefined) continue;
    const indexDirectories = new Set(
      [...paths]
        .filter((path) => path.toLowerCase().endsWith(suffix))
        .map(directoryOf),
    );
    const mailboxDirectories = new Set(
      mailboxes
        .filter((mailbox) => mailbox.format === format)
        .map((mailbox) => directoryOf(mailbox.path)),
    );
    count += [...indexDirectories].filter(
      (directory) => !mailboxDirectories.has(directory),
    ).length;
  }
  return count;
}

export interface DetectedArchive {
  scan: ScanResult;
  /** Every entry of the scan's walk; the first index run reads from them instead of walking again. */
  entries: readonly SourceEntry[];
}

export async function detectArchive(
  tree: SourceTree,
): Promise<DetectedArchive> {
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

  for (const entry of entries) {
    if (isSkippedFile(entry.path.slice(entry.path.lastIndexOf('/') + 1))) {
      skippedByExtension++;
      continue;
    }
    try {
      // size comes from the blob: a deferred getFile() failure reports 0 on the entry
      const blob = await entry.blob();
      if (blob.size === 0) {
        const format = summarizedFormat(entry.path, paths);
        if (format) found.push({ entry, format });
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

  const scan: ScanResult = {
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
      indexOnlyFolders: countIndexOnlyFolders(paths, mailboxes),
    },
    unreadablePaths: unreadablePaths.sort(),
    unlistedPaths: unlistedPaths.sort(),
  };
  return { scan, entries };
}
