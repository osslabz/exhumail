import { elementAt } from '../indexedAccess';
import type { ByteSource } from '../source/sourceTree';
import { readChunks, type ScanOptions } from './chunks';

function matchesRestAt(
  bytes: Uint8Array,
  pattern: Uint8Array,
  at: number,
): boolean {
  for (let i = 1; i < pattern.length; i++) {
    if (bytes[at + i] !== pattern[i]) return false;
  }
  return true;
}

/** Where `pattern` first starts in `bytes`, or -1. */
export function indexOfPattern(bytes: Uint8Array, pattern: Uint8Array): number {
  const last = bytes.byteLength - pattern.length;
  const first = elementAt(pattern, 0);
  for (
    let at = bytes.indexOf(first);
    at !== -1 && at <= last;
    at = bytes.indexOf(first, at + 1)
  ) {
    if (matchesRestAt(bytes, pattern, at)) return at;
  }
  return -1;
}

export class ByteCursor {
  readonly size: number;
  private readonly chunks: AsyncGenerator<Uint8Array>;
  private pieces: Uint8Array[] = [];
  /** Bytes of pieces[0] that are already behind the cursor. */
  private consumed = 0;
  private buffered = 0;
  private offset = 0;
  private failure: { error: unknown } | undefined;

  constructor(source: ByteSource, options: ScanOptions) {
    this.size = source.size;
    this.chunks = readChunks(source, options);
  }

  get position(): number {
    return this.offset;
  }

  async peek(length: number): Promise<Uint8Array> {
    this.assertAvailable(length);
    await this.fill(length);
    return this.gather(length);
  }

  async read(length: number): Promise<Uint8Array<ArrayBuffer>> {
    const bytes = (await this.peek(length)).slice();
    this.advance(length);
    return bytes;
  }

  async skip(length: number): Promise<void> {
    this.assertAvailable(length);
    for (let remaining = length; remaining > 0;) {
      if (this.buffered === 0) await this.fill(1);
      const step = Math.min(remaining, this.buffered);
      this.advance(step);
      remaining -= step;
    }
  }

  async seek(pattern: Uint8Array): Promise<number | undefined> {
    if (pattern.length === 0) throw new RangeError('seek pattern is empty');
    for (;;) {
      const found = this.indexOf(pattern);
      if (found !== -1) {
        this.advance(found);
        return this.offset;
      }
      // A match may straddle into the next chunk, so keep the tail that could start one.
      this.advance(Math.max(0, this.buffered - (pattern.length - 1)));
      if (this.offset + this.buffered >= this.size) {
        this.advance(this.buffered);
        return undefined;
      }
      await this.fill(this.buffered + 1);
    }
  }

  private indexOf(pattern: Uint8Array): number {
    return indexOfPattern(this.gather(this.buffered), pattern);
  }

  private assertAvailable(length: number): void {
    if (!Number.isInteger(length) || length < 0) {
      throw new RangeError(`length must be a non-negative integer: ${length}`);
    }
    if (this.offset + length > this.size) {
      throw new RangeError(
        `read of ${length} bytes at ${this.offset} passes the end at ${this.size}`,
      );
    }
  }

  private async fill(length: number): Promise<void> {
    while (this.buffered < length) {
      if (this.failure) throw this.failure.error;
      const next = await this.chunks.next().catch((error: unknown) => {
        this.failure = { error };
        throw error;
      });
      if (next.done) throw new RangeError('source ended before the cursor');
      this.pieces.push(next.value);
      this.buffered += next.value.byteLength;
    }
  }

  /** A view when the bytes sit in one piece. Otherwise the pieces are joined and kept as one. */
  private gather(length: number): Uint8Array {
    const first = this.pieces[0];
    if (first === undefined) return new Uint8Array(0);
    let head = first;
    if (first.byteLength - this.consumed < length) {
      const joined = new Uint8Array(this.buffered);
      let at = 0;
      for (const [i, piece] of this.pieces.entries()) {
        const part = i === 0 ? piece.subarray(this.consumed) : piece;
        joined.set(part, at);
        at += part.byteLength;
      }
      this.pieces = [joined];
      this.consumed = 0;
      head = joined;
    }
    return head.subarray(this.consumed, this.consumed + length);
  }

  private advance(length: number): void {
    this.offset += length;
    this.buffered -= length;
    this.consumed += length;
    for (
      let head = this.pieces[0];
      head !== undefined && this.consumed >= head.byteLength;
      head = this.pieces[0]
    ) {
      this.consumed -= head.byteLength;
      this.pieces.shift();
    }
  }
}
