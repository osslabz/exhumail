import { describe, expect, it } from 'vitest';
import {
  ByteCursor,
  indexOfPattern,
} from '../../../../src/core/readers/byteCursor.ts';
import { DEFAULT_CHUNK_SIZE } from '../../../../src/core/readers/types.ts';
import { countCopiedBytes } from '../../helpers/copyCounter.ts';
import { spySource } from '../../helpers/spySource.ts';

const encode = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes);
const ALPHABET = encode('abcdefghijklmnopqrstuvwxyz');

const cursorOver = (bytes: Uint8Array<ArrayBuffer>, chunkSize: number) =>
  new ByteCursor(new Blob([bytes]), { chunkSize });

describe.each([1, 2, 3, 5, 64, DEFAULT_CHUNK_SIZE])(
  'ByteCursor with chunkSize %i',
  (chunkSize) => {
    const cursor = (bytes = ALPHABET) => cursorOver(bytes, chunkSize);

    it('peeks without advancing', async () => {
      const c = cursor();
      expect(latin1(await c.peek(3))).toBe('abc');
      expect(latin1(await c.peek(3))).toBe('abc');
      expect(c.position).toBe(0);
    });

    it('reads a fresh copy and advances', async () => {
      const c = cursor();
      await c.skip(2);
      const bytes = await c.read(10);
      expect(latin1(bytes)).toBe('cdefghijkl');
      expect(bytes.buffer.byteLength).toBe(10);
      expect(c.position).toBe(12);
    });

    it('reads to the exact end', async () => {
      const c = cursor();
      expect(latin1(await c.read(26))).toBe('abcdefghijklmnopqrstuvwxyz');
      expect(c.position).toBe(26);
      expect((await c.read(0)).byteLength).toBe(0);
    });

    it('seeks a pattern at every offset', async () => {
      for (let k = 0; k <= 22; k++) {
        const c = cursor();
        expect(await c.seek(ALPHABET.slice(k, k + 4))).toBe(k);
        expect(c.position).toBe(k);
      }
    });

    it('seeks from the current position', async () => {
      const c = cursor(encode('abcabc'));
      await c.skip(1);
      expect(await c.seek(encode('abc'))).toBe(3);
    });

    it('seeks past a partial match', async () => {
      const c = cursor(Uint8Array.of(0x21, 0x09, 0x70, 0x21, 0x09, 0x70, 0x19));
      expect(await c.seek(Uint8Array.of(0x21, 0x09, 0x70, 0x19))).toBe(3);
    });

    it('skips and reads on after a peek that joined chunks', async () => {
      const c = cursor();
      expect(latin1(await c.peek(10))).toBe('abcdefghij');
      await c.skip(3);
      expect(c.position).toBe(3);
      expect(latin1(await c.read(5))).toBe('defgh');
      expect(latin1(await c.peek(4))).toBe('ijkl');
    });

    it('seeks after a peek that joined chunks', async () => {
      const c = cursor();
      await c.peek(10);
      await c.skip(2);
      expect(await c.seek(encode('klmn'))).toBe(10);
      expect(latin1(await c.read(4))).toBe('klmn');
      expect(await c.seek(encode('xyz'))).toBe(23);
    });

    it('moves to the end when the pattern is absent', async () => {
      const c = cursor();
      expect(await c.seek(encode('zz'))).toBeUndefined();
      expect(c.position).toBe(26);
    });

    it('reads each byte from the source once', async () => {
      const { source, slices } = spySource(ALPHABET);
      const c = new ByteCursor(source, { chunkSize });
      await c.skip(5);
      await c.read(10);
      await c.seek(encode('zz'));
      let next = 0;
      for (const [start, end] of slices) {
        expect(start).toBe(next);
        expect(end - start).toBeLessThanOrEqual(chunkSize);
        expect(end).toBeLessThanOrEqual(26);
        next = end;
      }
      expect(next).toBe(26);
    });
  },
);

describe('indexOfPattern', () => {
  it.each([
    ['abc', 'ab', 0],
    ['aaab', 'ab', 2],
    ['xaxabc', 'abc', 3],
    ['xxab', 'ab', 2],
    ['xxa', 'ab', -1],
    ['xab', 'abc', -1],
    ['aaa', 'ab', -1],
    ['xb', 'b', 1],
    ['', 'a', -1],
    ['ab', 'abc', -1],
  ])('in %j finds %j at %i', (haystack, pattern, expected) => {
    expect(indexOfPattern(encode(haystack), encode(pattern))).toBe(expected);
  });
});

describe('ByteCursor', () => {
  it('throws RangeError for a length past the end', async () => {
    const c = cursorOver(ALPHABET, 4);
    await expect(c.peek(27)).rejects.toBeInstanceOf(RangeError);
    await expect(c.read(27)).rejects.toBeInstanceOf(RangeError);
    await expect(c.skip(27)).rejects.toBeInstanceOf(RangeError);
    await c.skip(26);
    await expect(c.read(1)).rejects.toBeInstanceOf(RangeError);
  });

  it.each([-1, 1.5, Number.NaN])(
    'rejects a length of %s with RangeError',
    async (length) => {
      const c = cursorOver(ALPHABET, 4);
      await expect(c.peek(length)).rejects.toBeInstanceOf(RangeError);
      await expect(c.read(length)).rejects.toBeInstanceOf(RangeError);
      await expect(c.skip(length)).rejects.toBeInstanceOf(RangeError);
      expect(c.position).toBe(0);
    },
  );

  it('rejects an empty seek pattern with RangeError', async () => {
    const c = cursorOver(ALPHABET, 4);
    await expect(c.seek(new Uint8Array(0))).rejects.toBeInstanceOf(RangeError);
    expect(c.position).toBe(0);
  });

  it('rejects with the abort reason before the next chunk', async () => {
    const reason = new Error('stop');
    const controller = new AbortController();
    controller.abort(reason);
    const c = new ByteCursor(new Blob([ALPHABET]), {
      chunkSize: 4,
      signal: controller.signal,
    });
    await expect(c.read(8)).rejects.toBe(reason);
  });

  it('keeps rejecting with the abort reason after an abort', async () => {
    const reason = new Error('stop');
    const controller = new AbortController();
    const c = new ByteCursor(new Blob([ALPHABET]), {
      chunkSize: 4,
      signal: controller.signal,
    });
    await c.read(4);
    controller.abort(reason);
    await expect(c.read(8)).rejects.toBe(reason);
    await expect(c.read(8)).rejects.toBe(reason);
    await expect(c.seek(encode('zz'))).rejects.toBe(reason);
  });

  it('keeps rejecting with the chunk size error', async () => {
    const c = cursorOver(ALPHABET, 0);
    const first = await c.read(1).catch((error: unknown) => error);
    expect(first).toBeInstanceOf(RangeError);
    expect((first as RangeError).message).toMatch(/chunkSize/);
    await expect(c.read(1)).rejects.toBe(first);
  });

  it.each([0, 1.5])(
    'rejects chunk size %s that is not a positive integer',
    async (chunkSize) => {
      await expect(
        cursorOver(ALPHABET, chunkSize).read(1),
      ).rejects.toBeInstanceOf(RangeError);
    },
  );

  describe('seeking through data without the pattern', () => {
    const SIZE = 256 * 1024;
    const CHUNK = 1024;

    it('reads each chunk once', async () => {
      const { source, slices } = spySource(new Uint8Array(SIZE));
      const c = new ByteCursor(source, { chunkSize: CHUNK });
      expect(await c.seek(Uint8Array.of(0x21, 0x09, 0x70, 0x19))).toBe(
        undefined,
      );
      expect(c.position).toBe(SIZE);
      expect(slices).toHaveLength(SIZE / CHUNK);
    });

    it('copies each byte a bounded number of times', async () => {
      const copied = countCopiedBytes();
      const c = cursorOver(new Uint8Array(SIZE), CHUNK);
      await c.seek(Uint8Array.of(0x21, 0x09, 0x70, 0x19));
      expect(copied.bytes).toBeLessThanOrEqual(2 * SIZE);
    });
  });
});
