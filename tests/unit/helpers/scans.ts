import type {
  DetectedMailbox,
  ScanResult,
} from '../../../src/core/archive/model.ts';
import { counts } from './counts.ts';

export const detectedMailbox = (
  path: string,
  size: number,
): DetectedMailbox => ({
  path,
  format: 'mbox',
  size,
  lastModified: 0,
  folderPath: path,
});

export const scanOf = (
  mailboxes: readonly DetectedMailbox[],
  rootName = 'mail',
): ScanResult => ({
  rootName,
  mailboxes: [...mailboxes],
  tree: { name: rootName, path: '', mailboxes: [], children: [] },
  counts: counts({ mailboxes: mailboxes.length }),
  unreadablePaths: [],
  unlistedPaths: [],
});

/** `count` mailboxes `box-1` to `box-<count>` of 100 bytes each. */
export const scanWith = (count: number, rootName?: string): ScanResult =>
  scanOf(
    Array.from({ length: count }, (_, index) =>
      detectedMailbox(`box-${index + 1}`, 100),
    ),
    rootName,
  );
