import type { MailboxFormat } from '../archive/model';
import { unescapeMboxrdFrom } from './unescapeFrom';

/** The message as its sender wrote it, ready for `parseMessage` and `contentHash`. */
export function messageContent(
  bytes: Uint8Array,
  format: MailboxFormat,
): Uint8Array {
  return format === 'mbox' ? unescapeMboxrdFrom(bytes) : bytes;
}
