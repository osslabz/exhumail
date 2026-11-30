import type { ByteSource } from '../source/sourceTree';

export interface ScanOptions {
  chunkSize: number;
  signal?: AbortSignal;
}

export async function* readChunks(
  source: ByteSource,
  { chunkSize, signal }: ScanOptions,
): AsyncGenerator<Uint8Array> {
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    throw new RangeError(`chunkSize must be a positive integer: ${chunkSize}`);
  }
  for (let pos = 0; pos < source.size; pos += chunkSize) {
    signal?.throwIfAborted();
    const end = Math.min(pos + chunkSize, source.size);
    yield new Uint8Array(await source.slice(pos, end).arrayBuffer());
  }
}
