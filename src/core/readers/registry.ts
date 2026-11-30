import type { MailboxFormat } from '../archive/model';
import { mboxReader } from './mbox/mboxReader';
import { tbbReader } from './tbb/tbbReader';
import type { MailboxReader } from './types';

/** Typed over every format, so a format without a reader does not compile. */
export const MAILBOX_READERS: Readonly<Record<MailboxFormat, MailboxReader>> = {
  mbox: mboxReader,
  tbb: tbbReader,
};
