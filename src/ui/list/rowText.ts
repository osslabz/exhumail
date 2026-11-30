import type { MessageRow } from '../../core/query/searchMessages';
import { countLabel } from '../text/countLabel';

export function senderLabel(
  row: Pick<MessageRow, 'fromName' | 'fromEmail'>,
): string {
  return row.fromName.trim() || row.fromEmail.trim() || '(unknown sender)';
}

export function subjectLabel(subject: string): string {
  return subject.trim() || '(no subject)';
}

export function describeMessageCount(count: number): string {
  return count === 0 ? 'No messages' : countLabel(count, 'message', 'messages');
}
