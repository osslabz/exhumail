import type { DetectedMailbox } from '../archive/model';
import { treeWalkOf, type TreeWalk } from '../archive/scanCoverage';
import { isSkippedDirectory } from '../archive/skipLists';
import type { SourceEntry, SourceTree } from '../source/sourceTree';
import type { MailboxFile } from './types';

const missingFromTree = (): Promise<never> =>
  Promise.reject(new Error('File is no longer in the folder'));

export interface CollectedMailboxFiles {
  mailboxes: MailboxFile[];
  walk: TreeWalk;
}

/** Pairs each mailbox with its entry; one gone from the tree gets a failing blob, so the indexer keeps its data. */
export async function collectMailboxFiles(
  tree: SourceTree,
  mailboxes: readonly DetectedMailbox[],
  unreadablePaths: readonly string[],
  scanUnlistedPaths: readonly string[],
): Promise<CollectedMailboxFiles> {
  const entries: SourceEntry[] = [];
  const unlistedDirectories = [...scanUnlistedPaths];
  for await (const entry of tree.entries({
    skipDirectory: isSkippedDirectory,
    onUnreadableDirectory: (path) => unlistedDirectories.push(path),
  })) {
    entries.push(entry);
  }
  return pairMailboxFiles(
    entries,
    mailboxes,
    unreadablePaths,
    unlistedDirectories,
  );
}

/** Pairs each detected mailbox with its entry from one walk, as `collectMailboxFiles` does after its own walk. */
export function pairMailboxFiles(
  entries: readonly SourceEntry[],
  mailboxes: readonly DetectedMailbox[],
  unreadablePaths: readonly string[],
  unlistedPaths: readonly string[],
): CollectedMailboxFiles {
  const entryByPath = new Map(entries.map((entry) => [entry.path, entry]));
  const sources = mailboxes.map((mailbox) => {
    const entry = entryByPath.get(mailbox.path);
    return entry === undefined
      ? { ...mailbox, blob: missingFromTree }
      : {
          ...mailbox,
          size: entry.size,
          lastModified: entry.lastModified,
          blob: () => entry.blob(),
        };
  });
  return {
    mailboxes: sources,
    walk: treeWalkOf(unreadablePaths, unlistedPaths),
  };
}
