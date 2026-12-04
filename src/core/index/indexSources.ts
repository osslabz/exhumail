import type { DetectedMailbox } from '../archive/model';
import { isSkippedDirectory } from '../archive/skipLists';
import type { SourceEntry, SourceTree } from '../source/sourceTree';
import type { IndexSource, TreeWalk } from './types';

const missingFromTree = (): Promise<never> =>
  Promise.reject(new Error('File is no longer in the folder'));

export interface CollectedIndexSources {
  sources: IndexSource[];
  walk: TreeWalk;
}

/**
 * Walks the tree once and pairs each detected mailbox with its entry. A mailbox that has
 * left the tree gets a source whose blob fails, so the indexer keeps its data instead of
 * treating it as removed from the archive. The walk tells the indexer which stored sources
 * the scan or this walk could not check.
 */
export async function collectIndexSources(
  tree: SourceTree,
  mailboxes: readonly DetectedMailbox[],
  unreadablePaths: readonly string[],
  scanUnlistedPaths: readonly string[],
): Promise<CollectedIndexSources> {
  const entries: SourceEntry[] = [];
  const unlistedDirectories = [...scanUnlistedPaths];
  for await (const entry of tree.entries({
    skipDirectory: isSkippedDirectory,
    onUnreadableDirectory: (path) => unlistedDirectories.push(path),
  })) {
    entries.push(entry);
  }
  return pairIndexSources(
    entries,
    mailboxes,
    unreadablePaths,
    unlistedDirectories,
  );
}

/** Pairs each detected mailbox with its entry from one walk, as `collectIndexSources` does after its own walk. */
export function pairIndexSources(
  entries: readonly SourceEntry[],
  mailboxes: readonly DetectedMailbox[],
  unreadablePaths: readonly string[],
  unlistedPaths: readonly string[],
): CollectedIndexSources {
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
  const unreadable = new Set(unreadablePaths);
  const walk: TreeWalk = {
    isUnreadable: (path) => unreadable.has(path),
    isUnlisted: (path) =>
      unlistedPaths.some((directory) => path.startsWith(`${directory}/`)),
  };
  return { sources, walk };
}
