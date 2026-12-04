import type { MailboxFormatDescriptor } from '../types';
import { mboxReader } from './mboxReader';
import { isMboxSeparatorBytes } from './separator';
import { unescapeMboxrdFrom } from './unescapeFrom';

const LF = 0x0a;

function startsWithSeparator(head: Uint8Array): boolean {
  const lineEnd = head.indexOf(LF);
  return lineEnd >= 0 && isMboxSeparatorBytes(head.subarray(0, lineEnd + 1));
}

export const MBOX_FORMAT: MailboxFormatDescriptor = {
  reader: mboxReader,
  sniff: startsWithSeparator,
  folderNamedBy: 'file',
  messageContent: unescapeMboxrdFrom,
  summarySuffix: '.msf',
};
