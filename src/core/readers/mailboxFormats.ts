import type { MailboxFormat } from '../archive/model';
import { MBOX_FORMAT } from './mbox/mboxFormat';
import type { MboxAnomalyKind } from './mbox/mboxReader';
import { TBB_FORMAT } from './tbb/tbbFormat';
import type { TbbAnomalyKind } from './tbb/tbbReader';
import type { MailboxFormatDescriptor } from './types';

/** Typed over every format, so a format without a descriptor does not compile. */
export const MAILBOX_FORMATS: Readonly<
  Record<MailboxFormat, MailboxFormatDescriptor>
> = {
  mbox: MBOX_FORMAT,
  tbb: TBB_FORMAT,
};

export const MAILBOX_FORMAT_NAMES = Object.keys(
  MAILBOX_FORMATS,
) as readonly MailboxFormat[];

export type ReaderAnomalyKind = MboxAnomalyKind | TbbAnomalyKind;
