import { describe, expect, it } from 'vitest';
import { elementAt } from '../../../../src/core/indexedAccess.ts';
import { scanLines } from '../../../../src/core/readers/lineScanner.ts';
import { DEFAULT_CHUNK_SIZE } from '../../../../src/core/readers/types.ts';
import { collect } from '../../helpers/collect.ts';

const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes);
const encode = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

async function scan(source: Uint8Array<ArrayBuffer>, chunkSize: number) {
  const lines = await collect(scanLines(new Blob([source]), { chunkSize }));
  return lines.map(({ offset, bytes }) => ({ offset, text: latin1(bytes) }));
}

describe.each([1, 2, 3, 7, 64, DEFAULT_CHUNK_SIZE])(
  'scanLines with chunkSize %i',
  (chunkSize) => {
    it('yields each line with its EOL and byte offset', async () => {
      expect(await scan(encode('a\nbb\r\nccc'), chunkSize)).toEqual([
        { offset: 0, text: 'a\n' },
        { offset: 2, text: 'bb\r\n' },
        { offset: 6, text: 'ccc' },
      ]);
    });

    it('reassembles the source byte for byte', async () => {
      const source = Uint8Array.from([
        ...encode('one\ntwo\r\n\n\nlone\rcr\n'),
        0x00,
        0xff,
        ...encode('\r\ntail'),
      ]);
      const lines = await collect(scanLines(new Blob([source]), { chunkSize }));
      const joined = Uint8Array.from(lines.flatMap((l) => [...l.bytes]));
      expect(joined).toEqual(source);
      let expectedOffset = 0;
      for (const line of lines) {
        expect(line.offset).toBe(expectedOffset);
        expectedOffset += line.bytes.byteLength;
      }
    });

    it('yields nothing for an empty blob', async () => {
      expect(await scan(new Uint8Array(0), chunkSize)).toEqual([]);
    });
  },
);

describe('scanLines', () => {
  it('keeps a CRLF pair split across chunks in one line', async () => {
    const lines = await scan(encode('ab\r\ncd'), 3);
    expect(lines.map((l) => l.text)).toEqual(['ab\r\n', 'cd']);
  });

  it('treats a lone CR as line content', async () => {
    const lines = await scan(encode('a\rb\n'), 2);
    expect(lines.map((l) => l.text)).toEqual(['a\rb\n']);
  });

  it('yields a 4 MB line read in 1 KB chunks as one line', async () => {
    const size = 4 * 1024 * 1024;
    const source = new Uint8Array(size + 1).fill(0x41);
    source[size] = 0x0a;
    const lines = await collect(
      scanLines(new Blob([source]), { chunkSize: 1024 }),
    );
    expect(lines).toHaveLength(1);
    const line = elementAt(lines, 0);
    expect(line.offset).toBe(0);
    expect(line.bytes.byteLength).toBe(size + 1);
  });

  it('rejects with the abort reason when the signal is already aborted', async () => {
    const reason = new Error('stop');
    const controller = new AbortController();
    controller.abort(reason);
    await expect(
      collect(
        scanLines(new Blob(['a\n']), {
          chunkSize: 2,
          signal: controller.signal,
        }),
      ),
    ).rejects.toBe(reason);
  });

  it('stops at the next chunk after the signal aborts', async () => {
    const reason = new Error('stop');
    const controller = new AbortController();
    const lines = scanLines(new Blob(['a\nb\nc\n']), {
      chunkSize: 2,
      signal: controller.signal,
    });
    const first = await lines.next();
    expect(first.value).toMatchObject({ offset: 0 });
    controller.abort(reason);
    await expect(lines.next()).rejects.toBe(reason);
  });

  it.each([0, -1, 1.5, NaN])(
    'rejects a chunk size of %s that is not a positive integer',
    async (chunkSize) => {
      await expect(
        collect(scanLines(new Blob(['a']), { chunkSize })),
      ).rejects.toBeInstanceOf(RangeError);
    },
  );
});
