import type { DetectedMailbox } from '../archive/model';
import { isSkippedDirectory } from '../archive/skipLists';
import type { SourceEntry, SourceTree } from '../source/sourceTree';
import type { IndexSource } from './types';

const missingFromTree = (): Promise<never> =>
  Promise.reject(new Error('File is no longer in the folder'));

/**
 * Walks the tree once and pairs each detected mailbox with its entry. A mailbox that has
 * left the tree gets a source whose blob fails, so the indexer keeps its data instead of
 * treating it as removed from the archive.
 */
export async function collectIndexSources(
  tree: SourceTree,
  mailboxes: readonly DetectedMailbox[],
): Promise<IndexSource[]> {
  const entries = new Map<string, SourceEntry>();
  for await (const entry of tree.entries({
    skipDirectory: isSkippedDirectory,
  })) {
    entries.set(entry.path, entry);
  }
  return mailboxes.map((mailbox) => {
    const entry = entries.get(mailbox.path);
    return entry === undefined
      ? { ...mailbox, blob: missingFromTree }
      : {
          ...mailbox,
          size: entry.size,
          lastModified: entry.lastModified,
          blob: () => entry.blob(),
        };
  });
}
