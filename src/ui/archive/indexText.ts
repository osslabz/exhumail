import type { IndexReport, IssueCount } from '../../core/index/indexReport';
import type { IndexProgress, IssueKind } from '../../core/index/types';
import type { ReaderAnomalyKind } from '../../core/readers/mailboxFormats';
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

const mailboxes = (count: number) => countLabel(count, 'mailbox', 'mailboxes');

const regionsSkipped = (count: number) =>
  `${countLabel(count, 'damaged region', 'damaged regions')} skipped`;

const ANOMALY_TEXTS: Record<ReaderAnomalyKind, (count: number) => string> = {
  'missing-leading-separator': (count) =>
    `${mailboxes(count)} had text before the first message, which was skipped`,
  'bad-file-header-length': (count) =>
    `${mailboxes(count)} had a damaged file header, which was skipped`,
  'truncated-file-header': (count) =>
    `${mailboxes(count)} ended inside ${count === 1 ? 'its' : 'their'} file header and held no messages`,
  'bad-record-magic': (count) =>
    `${regionsSkipped(count)} where a message should start`,
  'bad-record-header-length': (count) =>
    `${regionsSkipped(count)} where a message header was broken`,
  'bad-record-length': (count) =>
    `${regionsSkipped(count)} where a message had the wrong length`,
  'record-exceeds-file': (count) =>
    `${regionsSkipped(count)} where a mailbox ended early`,
};

export function describeIssue(kind: IssueKind, count: number): string {
  switch (kind) {
    case 'parse-error':
      return `${countLabel(count, 'message', 'messages')} could not be parsed`;
    case 'read-error':
      return `${mailboxes(count)} could not be read`;
    default:
      return ANOMALY_TEXTS[
        kind.slice(ANOMALY_PREFIX.length) as ReaderAnomalyKind
      ](count);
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
