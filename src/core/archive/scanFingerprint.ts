import type { DetectedMailbox, ScanResult } from './model';
import { treeWalkOf } from './scanCoverage';

export interface MailboxSize {
  readonly path: string;
  readonly size: number;
}

/** The largest mailboxes of a scan with their sizes, paths in NFC. */
export type ScanFingerprint = readonly MailboxSize[];

export const FINGERPRINT_MAILBOX_LIMIT = 1000;

const nfc = (path: string): string => path.normalize('NFC');

const byPath = (a: MailboxSize, b: MailboxSize): number =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

/** The scan fields that tell which remembered mailboxes are still there. */
type ComparedScan = Pick<
  ScanResult,
  'mailboxes' | 'unreadablePaths' | 'unlistedPaths'
>;

const largestFirst = (sizes: MailboxSize[]): ScanFingerprint =>
  sizes
    .sort((a, b) => b.size - a.size || byPath(a, b))
    .slice(0, FINGERPRINT_MAILBOX_LIMIT);

const sizesOf = (mailboxes: readonly DetectedMailbox[]): MailboxSize[] =>
  mailboxes.map(({ path, size }) => ({ path: nfc(path), size }));

const coverageOf = (scan: ComparedScan) =>
  treeWalkOf(scan.unreadablePaths.map(nfc), scan.unlistedPaths.map(nfc));

/** The FINGERPRINT_MAILBOX_LIMIT largest mailboxes, larger first, ties by path. */
export function scanFingerprint(
  mailboxes: readonly DetectedMailbox[],
): ScanFingerprint {
  return largestFirst(sizesOf(mailboxes));
}

/** True when no remembered mailbox is gone or smaller and one was seen; an unreadable one counts as seen, one in an unlisted directory is skipped. */
export function matchesFingerprint(
  fingerprint: ScanFingerprint,
  scan: ComparedScan,
): boolean {
  const sizes = new Map(
    scan.mailboxes.map(({ path, size }) => [nfc(path), size]),
  );
  const coverage = coverageOf(scan);
  let seen = false;
  for (const { path, size } of fingerprint) {
    if (coverage.isUnlisted(path)) continue;
    if (!coverage.isUnreadable(path)) {
      const current = sizes.get(path);
      if (current === undefined || current < size) return false;
    }
    seen = true;
  }
  return seen;
}

/** The scan's fingerprint with each remembered mailbox the scan could not size kept at its remembered size. */
export function updateFingerprint(
  remembered: ScanFingerprint,
  scan: ComparedScan,
): ScanFingerprint {
  const coverage = coverageOf(scan);
  const unsized = remembered.filter(
    ({ path }) => coverage.isUnreadable(path) || coverage.isUnlisted(path),
  );
  return largestFirst([...sizesOf(scan.mailboxes), ...unsized]);
}
