import type { MailboxFormat } from '../archive/model';
import { MAILBOX_FORMATS } from '../readers/mailboxFormats';

/** The message as its sender wrote it, ready for `parseMessage` and `contentHash`. */
export function messageContent(
  bytes: Uint8Array,
  format: MailboxFormat,
): Uint8Array {
  return MAILBOX_FORMATS[format].messageContent(bytes);
}
