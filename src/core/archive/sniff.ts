import { isMboxSeparatorBytes } from '../readers/mbox/separator';
import { hasTbbFileMagic } from '../readers/tbb/magic';
import type { MailboxFormat } from './model';

export const SNIFF_BYTES = 1024;

const LF = 0x0a;
const CR = 0x0d;

export function sniffMailboxFormat(head: Uint8Array): MailboxFormat | null {
  if (hasTbbFileMagic(head)) return 'tbb';
  const lineEnd = head.indexOf(LF);
  if (lineEnd < 0) return null;
  const firstLine = head.subarray(
    0,
    lineEnd > 0 && head[lineEnd - 1] === CR ? lineEnd - 1 : lineEnd,
  );
  return isMboxSeparatorBytes(firstLine) ? 'mbox' : null;
}
