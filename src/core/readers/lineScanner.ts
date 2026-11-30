import { elementAt } from '../indexedAccess';
import type { ByteSource } from '../source/sourceTree';
import { readChunks, type ScanOptions } from './chunks';

const LF = 0x0a;

export interface ScannedLine {
  offset: number;
  /** Includes the line's EOL; may be a view into a chunk, which is never reused. */
  bytes: Uint8Array;
}

function concat(pieces: Uint8Array[]): Uint8Array {
  if (pieces.length === 1) return elementAt(pieces, 0);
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
  options: ScanOptions,
): AsyncGenerator<ScannedLine> {
  let carry: Uint8Array[] = [];
  let lineOffset = 0;
  let lineLength = 0;
  for await (const chunk of readChunks(source, options)) {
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
