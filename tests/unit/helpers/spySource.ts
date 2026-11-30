import type { ByteSource } from '../../../src/core/source/sourceTree';
import { toBlob } from './readAll';

export function spySource(bytes: Uint8Array<ArrayBuffer>): {
  source: ByteSource;
  slices: Array<[start: number, end: number]>;
} {
  const slices: Array<[start: number, end: number]> = [];
  const blob = toBlob(bytes);
  const source: ByteSource = {
    size: blob.size,
    slice(start = 0, end = blob.size) {
      slices.push([start, end]);
      return blob.slice(start, end);
    },
    arrayBuffer: () => blob.arrayBuffer(),
  };
  return { source, slices };
}
