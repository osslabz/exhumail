import type { ByteSource } from '../source/sourceTree';

const LF = 0x0a;

export interface ScannedLine {
  offset: number;
  /** Includes the line's EOL; may be a view into a chunk, which is never reused. */
  bytes: Uint8Array;
}

export interface ScanOptions {
  chunkSize: number;
  signal?: AbortSignal;
}

function concat(pieces: Uint8Array[]): Uint8Array {
  if (pieces.length === 1) return pieces[0];
  const joined = new Uint8Array(pieces.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const piece of pieces) {
    joined.set(piece, at);
    at += piece.byteLength;
  }
  return joined;
}

export async function* scanLines(
  source: ByteSource,
  { chunkSize, signal }: ScanOptions,
): AsyncGenerator<ScannedLine> {
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    throw new RangeError(`chunkSize must be a positive integer: ${chunkSize}`);
  }
  let carry: Uint8Array[] = [];
  let lineOffset = 0;
  let lineLength = 0;
  for (let pos = 0; pos < source.size; pos += chunkSize) {
    signal?.throwIfAborted();
    const chunk = new Uint8Array(
      await source.slice(pos, pos + chunkSize).arrayBuffer(),
    );
    let start = 0;
    for (
      let eol = chunk.indexOf(LF, start);
      eol !== -1;
      eol = chunk.indexOf(LF, start)
    ) {
      carry.push(chunk.subarray(start, eol + 1));
      lineLength += eol + 1 - start;
      yield { offset: lineOffset, bytes: concat(carry) };
      lineOffset += lineLength;
      lineLength = 0;
      carry = [];
      start = eol + 1;
    }
    if (start < chunk.byteLength) {
      carry.push(chunk.subarray(start));
      lineLength += chunk.byteLength - start;
    }
  }
  if (carry.length > 0) yield { offset: lineOffset, bytes: concat(carry) };
}
