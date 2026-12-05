import type { IndexReport, IssueCount } from '../../core/index/indexReport';
import type { IndexProgress, IssueKind } from '../../core/index/types';
import { countLabel } from '../text/countLabel';
import { endSentence } from '../text/endSentence';
import { formatBytes } from './formatBytes';

export function describeProgress({ mailbox, archive }: IndexProgress): string {
  const folder = mailbox?.folderPath.normalize('NFC') ?? '';
  const subject = folder === '' ? 'Indexing' : `Indexing ${folder}`;
  const mailboxes = countLabel(archive.mailboxesTotal, 'mailbox', 'mailboxes');
  const messages = countLabel(archive.messages, 'message', 'messages');
  return `${subject}: ${archive.mailboxesDone} of ${mailboxes}, ${messages}, ${formatBytes(archive.bytesRead)} of ${formatBytes(archive.bytesTotal)}`;
}

export function describeOpenFailure(reason: string): string {
  return `The index could not be opened: ${endSentence(reason)} Close the archive and open it again.`;
}

export function describeWriteFailure(reason: string): string {
  return `The index could not be saved: ${endSentence(reason)} Free some disk space, then resume indexing.`;
}

const ANOMALY_PREFIX = 'anomaly:';

export function describeIssue(kind: IssueKind, count: number): string {
  switch (kind) {
    case 'parse-error':
      return `${countLabel(count, 'message', 'messages')} could not be parsed`;
    case 'read-error':
      return `${countLabel(count, 'mailbox', 'mailboxes')} could not be read`;
    default:
      return `${countLabel(count, 'damaged region', 'damaged regions')} (${kind.slice(ANOMALY_PREFIX.length)})`;
  }
}

export function summarizeIssues(report: IndexReport): IssueCount[] {
  const counts = new Map<IssueKind, number>();
  for (const { issues } of report.mailboxes) {
    for (const { kind, count } of issues) {
      counts.set(kind, (counts.get(kind) ?? 0) + count);
    }
  }
  return [...counts]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0));
}

/** An index that no run finished: it lists what the last run reached and nothing more. */
export const isIndexUnfinished = (report: IndexReport): boolean =>
  report.mailboxes.length === 0 ||
  report.mailboxes.some(({ complete }) => !complete);

export function describeStorageEstimate(
  { usage, quota }: { usage: number; quota: number },
  persisted: boolean,
): string {
  const text = `Storage: ${formatBytes(usage)} of ${formatBytes(quota)} used`;
  return persisted ? `${text} (persistent)` : text;
}
