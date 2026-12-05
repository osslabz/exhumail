import type { MessageRow } from '../../core/query/searchMessages';
import { countLabel } from '../text/countLabel';

export function fromLabel(from: string): string {
  return from.trim() || '(unknown sender)';
}

export function senderLabel(
  row: Pick<MessageRow, 'fromName' | 'fromEmail'>,
): string {
  return fromLabel(row.fromName.trim() || row.fromEmail);
}

export function subjectLabel(subject: string): string {
  return subject.trim() || '(no subject)';
}

/** What bold and strike-through show, for assistive technology: 'Unread', 'Deleted', 'Unread, deleted' or ''. */
export function rowStatus(
  row: Pick<MessageRow, 'isUnread' | 'isDeleted'>,
): string {
  if (row.isUnread && row.isDeleted) return 'Unread, deleted';
  if (row.isUnread) return 'Unread';
  if (row.isDeleted) return 'Deleted';
  return '';
}

export function describeMessageCount(count: number): string {
  return count === 0 ? 'No messages' : countLabel(count, 'message', 'messages');
}
