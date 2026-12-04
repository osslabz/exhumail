import {
  MAILBOX_FORMAT_NAMES,
  MAILBOX_FORMATS,
} from '../readers/mailboxFormats';
import type { MailboxFormat } from './model';

export const SNIFF_BYTES = 1024;

export function sniffMailboxFormat(head: Uint8Array): MailboxFormat | null {
  return (
    MAILBOX_FORMAT_NAMES.find((format) =>
      MAILBOX_FORMATS[format].sniff(head),
    ) ?? null
  );
}
