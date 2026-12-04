import { MAILBOX_FORMATS } from '../readers/mailboxFormats';
import type { MailboxFormat } from './model';

export const SNIFF_BYTES = 1024;

const FORMATS = Object.keys(MAILBOX_FORMATS) as MailboxFormat[];

export function sniffMailboxFormat(head: Uint8Array): MailboxFormat | null {
  return FORMATS.find((format) => MAILBOX_FORMATS[format].sniff(head)) ?? null;
}
