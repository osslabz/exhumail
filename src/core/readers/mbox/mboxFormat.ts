import type { MailboxFormatDescriptor } from '../types';
import { mboxReader } from './mboxReader';
import {
  isBareMboxSeparatorBytes,
  isHeaderFieldBytes,
  isMboxSeparatorBytes,
} from './separator';
import { unescapeMboxrdFrom } from './unescapeFrom';

const LF = 0x0a;

function startsWithSeparator(head: Uint8Array): boolean {
  const lineEnd = head.indexOf(LF);
  if (lineEnd < 0) return false;
  const firstLine = head.subarray(0, lineEnd + 1);
  if (isBareMboxSeparatorBytes(firstLine)) {
    return isHeaderFieldBytes(head.subarray(lineEnd + 1));
  }
  return isMboxSeparatorBytes(firstLine);
}

export const MBOX_FORMAT: MailboxFormatDescriptor = {
  reader: mboxReader,
  sniff: startsWithSeparator,
  folderNamedBy: 'file',
  messageContent: unescapeMboxrdFrom,
  summarySuffix: '.msf',
};
