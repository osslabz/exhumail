import type { MailboxFormatDescriptor } from '../types';
import { hasTbbFileMagic } from './magic';
import { tbbReader } from './tbbReader';

export const TBB_FORMAT: MailboxFormatDescriptor = {
  reader: tbbReader,
  sniff: hasTbbFileMagic,
  folderNamedBy: 'directory',
  messageContent: (bytes) => bytes,
  folderIndexSuffix: '.tbi',
};
