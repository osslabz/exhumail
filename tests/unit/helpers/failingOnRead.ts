import type { MailboxFile } from '../../../src/core/index/types';
import type { ByteSource } from '../../../src/core/source/sourceTree';
import { memoryMailboxFile } from './corpusMessage';

/** Rejects the arrayBuffer() call with the given 1-based number, counted over all slices. */
export function failingOnRead(
  bytes: Uint8Array,
  failingCall: number,
  overrides: Partial<Pick<MailboxFile, 'lastModified'>> = {},
): MailboxFile {
  let calls = 0;
  const wrap = (start: number, end: number): ByteSource => ({
    size: end - start,
    slice: (from = 0, to = end - start) =>
      wrap(start + from, Math.min(start + to, end)),
    arrayBuffer: () => {
      calls += 1;
      return calls === failingCall
        ? Promise.reject(new DOMException('changed', 'NotReadableError'))
        : Promise.resolve(bytes.slice(start, end).buffer);
    },
  });
  return {
    ...memoryMailboxFile('a.mbox', bytes, overrides),
    blob: () => Promise.resolve(wrap(0, bytes.length)),
  };
}
