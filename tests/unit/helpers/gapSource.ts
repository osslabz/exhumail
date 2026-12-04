import type { ByteSource } from '../../../src/core/source/sourceTree';

/** A virtual source: `head`, then `gap` zero bytes, then `tail`. Holds only head and tail; `onRead` gets the length of every arrayBuffer() result. */
export function gapSource(
  head: Uint8Array,
  gap: number,
  tail: Uint8Array,
  onRead?: (length: number) => void,
): ByteSource {
  const tailStart = head.length + gap;

  const bytesOf = (start: number, end: number): Uint8Array<ArrayBuffer> => {
    const bytes = new Uint8Array(end - start);
    if (start < head.length) {
      bytes.set(head.subarray(start, Math.min(end, head.length)));
    }
    if (end > tailStart) {
      bytes.set(
        tail.subarray(Math.max(start - tailStart, 0), end - tailStart),
        Math.max(tailStart - start, 0),
      );
    }
    return bytes;
  };

  const view = (start: number, end: number): ByteSource => ({
    size: end - start,
    slice: (from = 0, to = end - start) =>
      view(start + from, Math.min(start + to, end)),
    arrayBuffer: () => {
      onRead?.(end - start);
      return Promise.resolve(bytesOf(start, end).buffer);
    },
  });
  return view(0, tailStart + tail.length);
}
