import type { ByteSource } from '../../../src/core/source/sourceTree';

const FILLER_LINE_LENGTH = 2 ** 20;

function fillerLine(): Uint8Array {
  const line = new Uint8Array(FILLER_LINE_LENGTH).fill(0x20);
  line[FILLER_LINE_LENGTH - 1] = 0x0a;
  return line;
}

/** A virtual mailbox: `padding` bytes of 1 MiB filler lines (spaces, then LF), then `tail`. Holds only the tail and one filler line. */
export function paddedSource(padding: number, tail: Uint8Array): ByteSource {
  const line = fillerLine();

  const copyFiller = (target: Uint8Array, start: number, end: number) => {
    for (let position = start; position < end;) {
      const lineOffset = position % FILLER_LINE_LENGTH;
      const count = Math.min(FILLER_LINE_LENGTH - lineOffset, end - position);
      target.set(
        line.subarray(lineOffset, lineOffset + count),
        position - start,
      );
      position += count;
    }
  };

  const bytesOf = (start: number, end: number): Uint8Array<ArrayBuffer> => {
    const bytes = new Uint8Array(end - start);
    copyFiller(bytes, start, Math.min(end, padding));
    if (end > padding) {
      bytes.set(
        tail.subarray(Math.max(start - padding, 0), end - padding),
        Math.max(padding - start, 0),
      );
    }
    return bytes;
  };

  const view = (start: number, end: number): ByteSource => ({
    size: end - start,
    slice: (from = 0, to = end - start) =>
      view(start + from, Math.min(start + to, end)),
    arrayBuffer: () => Promise.resolve(bytesOf(start, end).buffer),
  });
  return view(0, padding + tail.length);
}
