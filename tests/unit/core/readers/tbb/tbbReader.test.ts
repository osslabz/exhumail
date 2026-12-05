import { describe, expect, it } from 'vitest';
import { FormatError } from '../../../../../src/core/errors';
import { elementAt } from '../../../../../src/core/indexedAccess';
import { tbbReader } from '../../../../../src/core/readers/tbb/tbbReader';
import { flagsFromTbbStatus } from '../../../../../src/core/readers/tbb/status';
import {
  TBB_FILE_HEADER_LENGTH,
  TBB_RECORD_MAGIC,
} from '../../../../../src/core/readers/tbb/magic';
import {
  DEFAULT_CHUNK_SIZE,
  type ReadOptions,
  type ReaderAnomaly,
} from '../../../../../src/core/readers/types';
import {
  MBOX_CASES,
  plainMessage,
} from '../../../../../scripts/fixtures/mboxCases';
import {
  CORRUPT_BASES,
  TBB_BASES,
  TBB_RECORD_HEADER_LENGTH,
  patchU16,
  patchU32,
  tbbBase,
  type TbbLayout,
  type TbbRecordSpec,
} from '../../../../../scripts/fixtures/tbb';
import { collect } from '../../../helpers/collect';
import { countCopiedBytes } from '../../../helpers/copyCounter';
import { defined } from '../../../helpers/defined';
import { gapSource } from '../../../helpers/gapSource';
import { readAllWith, toBlob } from '../../../helpers/readAll';
import { countSearchedBytes } from '../../../helpers/searchCounter';
import { spySource } from '../../../helpers/spySource';

const MESSAGE_LENGTH_OFFSET = 36;

const R = (i: number): TbbRecordSpec => ({
  message: plainMessage({ subject: `Record ${i}` }),
  receivedAt: 1_000_000_000 + i,
  flags: 2,
});

const readTbb = (bytes: Uint8Array, options?: ReadOptions) =>
  readAllWith(tbbReader, bytes, options);

const record = (layout: TbbLayout, i: number) => elementAt(layout.records, i);

const o = (layout: TbbLayout, i: number) => record(layout, i).offset;

const end = (layout: TbbLayout, i: number) =>
  record(layout, i).messageOffset + record(layout, i).messageLength;

function fakeMagicOffset({ bytes, records }: TbbLayout): number {
  for (let at = elementAt(records, 1).messageOffset; at < bytes.length; at++) {
    if (TBB_RECORD_MAGIC.every((byte, i) => bytes[at + i] === byte)) return at;
  }
  throw new Error('no record magic inside the carrier');
}

function expectRecords(layout: TbbLayout, indices: readonly number[]) {
  return indices.map((i) => ({
    offset: record(layout, i).messageOffset,
    length: record(layout, i).messageLength,
  }));
}

const place = (messages: { offset: number; length: number }[]) =>
  messages.map(({ offset, length }) => ({ offset, length }));

interface Corruption {
  name: (typeof CORRUPT_BASES)[number];
  recovered: number[];
  anomalies: (layout: TbbLayout) => ReaderAnomaly[];
}

const CORRUPTIONS: Corruption[] = [
  {
    name: 'bad-record-magic',
    recovered: [0, 2, 3],
    anomalies: (l) => [
      { kind: 'bad-record-magic', offset: o(l, 1), resumeOffset: o(l, 2) },
    ],
  },
  {
    name: 'length-overruns-file',
    recovered: [0, 1, 3],
    anomalies: (l) => [
      { kind: 'record-exceeds-file', offset: o(l, 2), resumeOffset: o(l, 3) },
    ],
  },
  {
    name: 'truncated-tail',
    recovered: [0, 1],
    anomalies: (l) => [
      {
        kind: 'record-exceeds-file',
        offset: o(l, 2),
        resumeOffset: l.bytes.length,
      },
    ],
  },
  {
    name: 'truncated-record-header',
    recovered: [0, 1],
    anomalies: (l) => [
      {
        kind: 'record-exceeds-file',
        offset: o(l, 2),
        resumeOffset: l.bytes.length,
      },
    ],
  },
  {
    name: 'garbage-between-records',
    recovered: [0, 1, 2],
    anomalies: (l) => [
      { kind: 'bad-record-magic', offset: end(l, 0), resumeOffset: o(l, 1) },
      { kind: 'bad-record-magic', offset: end(l, 1), resumeOffset: o(l, 2) },
    ],
  },
  {
    name: 'record-header-too-short',
    recovered: [0, 2],
    anomalies: (l) => [
      {
        kind: 'bad-record-header-length',
        offset: o(l, 1),
        resumeOffset: o(l, 2),
      },
    ],
  },
  {
    name: 'bad-file-header-length',
    recovered: [0, 1, 2],
    anomalies: (l) => [
      { kind: 'bad-file-header-length', offset: 4, resumeOffset: o(l, 0) },
    ],
  },
  {
    name: 'fake-magic-after-bad-magic',
    recovered: [0, 2, 3],
    anomalies: (l) => [
      {
        kind: 'bad-record-magic',
        offset: o(l, 1),
        resumeOffset: fakeMagicOffset(l),
      },
      {
        kind: 'record-exceeds-file',
        offset: fakeMagicOffset(l),
        resumeOffset: o(l, 2),
      },
    ],
  },
];

describe.each([1, 2, 3, 5, 47, 48, 49, 4096, DEFAULT_CHUNK_SIZE])(
  'tbbReader with chunkSize %i',
  (chunkSize) => {
    it.each([
      'valid',
      'nul-in-message',
      'magic-in-message',
      'record-header-0x40',
      'empty',
    ] as const)('reads every record of %s', async (name) => {
      const layout = TBB_BASES[name]();
      const { messages, anomalies } = await readTbb(layout.bytes, {
        chunkSize,
      });
      expect(place(messages)).toEqual(
        expectRecords(
          layout,
          layout.records.map((_, i) => i),
        ),
      );
      for (const message of messages) {
        expect(message.bytes).toEqual(
          layout.bytes.slice(message.offset, message.offset + message.length),
        );
      }
      expect(anomalies).toEqual([]);
    });

    it.each(CORRUPTIONS)('recovers $name', async (corruption) => {
      const layout = TBB_BASES[corruption.name]();
      const { messages, anomalies } = await readTbb(layout.bytes, {
        chunkSize,
      });
      expect(place(messages)).toEqual(
        expectRecords(layout, corruption.recovered),
      );
      expect(anomalies).toEqual(corruption.anomalies(layout));
    });
  },
);

describe('tbbReader', () => {
  it('covers every corrupt base', () => {
    expect(CORRUPTIONS.map(({ name }) => name)).toEqual([...CORRUPT_BASES]);
  });

  it('maps the header fields', async () => {
    const { messages } = await readTbb(TBB_BASES.valid().bytes);
    expect(messages.map((m) => m.receivedAt)).toEqual([
      1106309614,
      883613263,
      1000000000,
      1000000060,
      1000000120,
      1000000180,
      1000000240,
      undefined,
    ]);
    expect(messages.map((m) => m.flags)).toEqual(
      [0, 2, 18, 6, 66, 130, 3, 2].map(flagsFromTbbStatus),
    );
    expect('receivedAt' in elementAt(messages, 7)).toBe(false);
  });

  it('uses the header length field', async () => {
    const layout = TBB_BASES['record-header-0x40']();
    const { messages } = await readTbb(layout.bytes);
    expect(elementAt(messages, 1).offset).toBe(o(layout, 1) + 0x40);
  });

  it('yields a zero-length message', async () => {
    const layout = tbbBase([{ message: new Uint8Array(0) }, R(1)]);
    const { messages, anomalies } = await readTbb(layout.bytes);
    expect(messages.map((m) => m.length)).toEqual([
      0,
      record(layout, 1).messageLength,
    ]);
    expect(anomalies).toEqual([]);
  });

  it('yields an empty message at the end of the file', async () => {
    const layout = tbbBase([R(0), { message: new Uint8Array(0) }]);
    const { messages, anomalies } = await readTbb(layout.bytes);
    expect(messages.map((m) => m.length)).toEqual([
      record(layout, 0).messageLength,
      0,
    ]);
    expect(elementAt(messages, 1).offset).toBe(layout.bytes.length);
    expect(anomalies).toEqual([]);
  });

  it.each([1, 3, 10])(
    'rejects a length %i bytes too long and resumes at the next record',
    async (excess) => {
      const layout = tbbBase([R(0), R(1), R(2), R(3)]);
      const bytes = patchU32(
        layout.bytes,
        o(layout, 1) + MESSAGE_LENGTH_OFFSET,
        record(layout, 1).messageLength + excess,
      );
      const { messages, anomalies } = await readTbb(bytes);
      expect(place(messages)).toEqual(expectRecords(layout, [0, 2, 3]));
      expect(anomalies).toEqual([
        {
          kind: 'bad-record-length',
          offset: o(layout, 1),
          resumeOffset: o(layout, 2),
        },
      ]);
    },
  );

  it('keeps the last record when stray bytes follow it', async () => {
    const layout = tbbBase([R(0), R(1)]);
    const bytes = new Uint8Array([...layout.bytes, 0, 1, 2]);
    const { messages, anomalies } = await readTbb(bytes);
    expect(place(messages)).toEqual(expectRecords(layout, [0, 1]));
    expect(anomalies).toEqual([
      {
        kind: 'record-exceeds-file',
        offset: end(layout, 1),
        resumeOffset: bytes.length,
      },
    ]);
  });

  it('keeps a record that holds the magic bytes and ends on a record boundary', async () => {
    const layout = TBB_BASES['magic-in-message']();
    expect(fakeMagicOffset(layout)).toBeLessThan(end(layout, 1));
    const { messages, anomalies } = await readTbb(layout.bytes);
    expect(place(messages)).toEqual(expectRecords(layout, [0, 1, 2]));
    expect(anomalies).toEqual([]);
  });

  it('rejects a record that holds the magic bytes when its end is off a boundary', async () => {
    const layout = TBB_BASES['magic-in-message']();
    const bytes = patchU32(
      layout.bytes,
      o(layout, 1) + MESSAGE_LENGTH_OFFSET,
      record(layout, 1).messageLength + 1,
    );
    const { messages, anomalies } = await readTbb(bytes);
    expect(place(messages)).toEqual(expectRecords(layout, [0, 2]));
    // The magic inside the message claims a header length past the end of the file.
    expect(anomalies).toEqual([
      {
        kind: 'bad-record-length',
        offset: o(layout, 1),
        resumeOffset: fakeMagicOffset(layout),
      },
      {
        kind: 'record-exceeds-file',
        offset: fakeMagicOffset(layout),
        resumeOffset: o(layout, 2),
      },
    ]);
  });

  it('checks a length of gigabytes without reading the record', async () => {
    const layout = tbbBase([R(0), R(1)]);
    const head = patchU32(
      layout.bytes,
      o(layout, 1) + MESSAGE_LENGTH_OFFSET,
      2 ** 31,
    );
    const gap = 2 ** 31 + 2 ** 20;
    const tail = tbbBase([R(2)]).bytes.subarray(TBB_FILE_HEADER_LENGTH);
    const controller = new AbortController();
    const anomalies: ReaderAnomaly[] = [];
    let handedOut = 0;
    let endChecked = false;
    // The resync streams through the gap, so after the read of the four bytes at the record end only chunk-sized reads may follow.
    const source = gapSource(head, gap, tail, (length) => {
      handedOut += length;
      if (!endChecked && length === TBB_RECORD_MAGIC.length) {
        endChecked = true;
        return;
      }
      if (!endChecked && handedOut > DEFAULT_CHUNK_SIZE) {
        controller.abort(
          new Error('read past one chunk before checking the record end'),
        );
      }
      if (endChecked && length > DEFAULT_CHUNK_SIZE + TBB_RECORD_MAGIC.length) {
        controller.abort(
          new Error('read more than one chunk after checking the record end'),
        );
      }
    });
    const messages = await collect(
      tbbReader.read(source, {
        signal: controller.signal,
        onAnomaly: (anomaly) => anomalies.push(anomaly),
      }),
    );
    expect(messages.map(({ offset }) => offset)).toEqual([
      record(layout, 0).messageOffset,
      head.length + gap + TBB_RECORD_HEADER_LENGTH,
    ]);
    expect(anomalies).toEqual([
      {
        kind: 'bad-record-length',
        offset: o(layout, 1),
        resumeOffset: head.length + gap,
      },
    ]);
  }, 30_000);

  it('reads a record past the peek limit that ends at a record magic', async () => {
    const layout = tbbBase([R(0), R(1)]);
    const gap = 16 * 1024 * 1024;
    const length = record(layout, 1).messageLength + gap;
    const head = patchU32(
      layout.bytes,
      o(layout, 1) + MESSAGE_LENGTH_OFFSET,
      length,
    );
    const tail = tbbBase([R(2)]).bytes.subarray(TBB_FILE_HEADER_LENGTH);
    const anomalies: ReaderAnomaly[] = [];
    const messages = await collect(
      tbbReader.read(gapSource(head, gap, tail), {
        onAnomaly: (anomaly) => anomalies.push(anomaly),
      }),
    );
    expect(place(messages)).toEqual([
      ...expectRecords(layout, [0]),
      { offset: record(layout, 1).messageOffset, length },
      {
        offset: head.length + gap + TBB_RECORD_HEADER_LENGTH,
        length: elementAt(tbbBase([R(2)]).records, 0).messageLength,
      },
    ]);
    expect(anomalies).toEqual([]);
  });

  it('recovers after a too-short length', async () => {
    const layout = tbbBase([R(0), R(1), R(2), R(3)]);
    const bytes = patchU32(
      layout.bytes,
      o(layout, 1) + MESSAGE_LENGTH_OFFSET,
      record(layout, 1).messageLength - 10,
    );
    const { messages, anomalies } = await readTbb(bytes);
    expect(place(messages)).toEqual([
      ...expectRecords(layout, [0]),
      {
        offset: record(layout, 1).messageOffset,
        length: record(layout, 1).messageLength - 10,
      },
      ...expectRecords(layout, [2, 3]),
    ]);
    expect(anomalies).toEqual([
      {
        kind: 'bad-record-magic',
        offset: end(layout, 1) - 10,
        resumeOffset: o(layout, 2),
      },
    ]);
  });

  it.each([1, 2, 3, 4, 5, 6, 7])(
    'reports a %i-byte tail after the last record',
    async (tailLength) => {
      const { bytes } = TBB_BASES.empty();
      const tail = Uint8Array.of(0x21, 0x09, 0x70, 0x19, 0x30, 0x00, 0x00);
      const withTail = new Uint8Array(bytes.length + tailLength);
      withTail.set(bytes);
      withTail.set(tail.subarray(0, tailLength), bytes.length);
      const { messages, anomalies } = await readTbb(withTail);
      expect(messages).toEqual([]);
      expect(anomalies).toEqual([
        {
          kind: 'record-exceeds-file',
          offset: TBB_FILE_HEADER_LENGTH,
          resumeOffset: withTail.length,
        },
      ]);
    },
  );

  it('reports a 4-byte tail that is not the record magic', async () => {
    const { bytes } = TBB_BASES.empty();
    const withTail = new Uint8Array(bytes.length + 4);
    withTail.set(bytes);
    withTail.set([0x00, 0x01, 0x02, 0x03], bytes.length);
    const { messages, anomalies } = await readTbb(withTail);
    expect(messages).toEqual([]);
    expect(anomalies).toEqual([
      {
        kind: 'bad-record-magic',
        offset: TBB_FILE_HEADER_LENGTH,
        resumeOffset: withTail.length,
      },
    ]);
  });

  it.each([4, 5])(
    'reports a %i-byte file that starts with the signature',
    async (length) => {
      const bytes = TBB_BASES.empty().bytes.slice(0, length);
      const { messages, anomalies } = await readTbb(bytes);
      expect(messages).toEqual([]);
      expect(anomalies).toEqual([
        { kind: 'truncated-file-header', offset: 0, resumeOffset: length },
      ]);
    },
  );

  it('reads a record header of 40 bytes', async () => {
    const layout = tbbBase([R(0), { ...R(1), headerLength: 40 }, R(2)]);
    const { messages, anomalies } = await readTbb(layout.bytes);
    expect(place(messages)).toEqual(expectRecords(layout, [0, 1, 2]));
    expect(anomalies).toEqual([]);
  });

  it('rejects a record header of 39 bytes', async () => {
    const layout = tbbBase([R(0), R(1), R(2)]);
    const bytes = patchU16(layout.bytes, o(layout, 1) + 4, 39);
    const { messages, anomalies } = await readTbb(bytes);
    expect(place(messages)).toEqual(expectRecords(layout, [0, 2]));
    expect(anomalies).toEqual([
      {
        kind: 'bad-record-header-length',
        offset: o(layout, 1),
        resumeOffset: o(layout, 2),
      },
    ]);
  });

  it.each([1, 2, 3])(
    'recovers a record %i bytes after the failure',
    async (gap) => {
      const layout = tbbBase([R(0), { garbage: new Uint8Array(gap) }, R(1)]);
      const { messages, anomalies } = await readTbb(layout.bytes);
      expect(place(messages)).toEqual(expectRecords(layout, [0, 1]));
      expect(anomalies).toEqual([
        {
          kind: 'bad-record-magic',
          offset: end(layout, 0),
          resumeOffset: o(layout, 1),
        },
      ]);
    },
  );

  describe('scanning zeros after the last record', () => {
    const ZEROS = 256 * 1024;
    const CHUNK = 1024;

    const withZeros = () => {
      const layout = tbbBase([R(0)]);
      const bytes = new Uint8Array(layout.bytes.length + ZEROS);
      bytes.set(layout.bytes);
      return { layout, bytes };
    };

    it('reports one anomaly', async () => {
      const { layout, bytes } = withZeros();
      const { messages, anomalies } = await readTbb(bytes, {
        chunkSize: CHUNK,
      });
      expect(messages).toHaveLength(1);
      expect(anomalies).toEqual([
        {
          kind: 'bad-record-magic',
          offset: end(layout, 0),
          resumeOffset: bytes.length,
        },
      ]);
    });

    it('reads each chunk once', async () => {
      const { bytes } = withZeros();
      const { source, slices } = spySource(bytes);
      await collect(tbbReader.read(source, { chunkSize: CHUNK }));
      expect(slices.length).toBeLessThanOrEqual(
        Math.ceil(bytes.length / CHUNK),
      );
    });

    it('copies each byte a bounded number of times', async () => {
      const { bytes } = withZeros();
      const copied = countCopiedBytes();
      await readTbb(bytes, { chunkSize: CHUNK });
      expect(copied.bytes).toBeLessThanOrEqual(2 * bytes.length);
    });
  });

  it.each([
    ['one header length', () => 0x400],
    ['shrinking header lengths', (slot: number) => 0x400 - 9 * slot],
  ])(
    'searches each byte for a magic a bounded number of times with %s',
    async (_, headerLength) => {
      // A record every 8 bytes; bytes 4 to 7 of each give a header length and a message length over 0x10000, so every message starts past the last record and holds the one magic.
      const slots = 100;
      const base = TBB_FILE_HEADER_LENGTH;
      const bytes = new Uint8Array(
        base + 2 * headerLength(0) + 0x10000 + 8 * slots,
      );
      bytes.set(TBB_BASES.empty().bytes);
      for (let slot = 0; slot < slots + 4; slot++) {
        if (slot < slots) bytes.set(TBB_RECORD_MAGIC, base + 8 * slot);
        new DataView(bytes.buffer).setUint32(
          base + 8 * slot + 4,
          0x10000 + headerLength(slot),
          true,
        );
      }
      const magicInMessages = base + headerLength(0) + 0x8000;
      bytes.set(TBB_RECORD_MAGIC, magicInMessages);
      const searched = countSearchedBytes();
      const { messages, anomalies } = await readTbb(bytes);
      expect(messages).toEqual([]);
      expect(anomalies).toEqual([
        ...Array.from({ length: slots }, (_, slot) => ({
          kind: 'bad-record-length',
          offset: base + 8 * slot,
          resumeOffset:
            slot < slots - 1 ? base + 8 * (slot + 1) : magicInMessages,
        })),
        {
          kind: 'bad-record-header-length',
          offset: magicInMessages,
          resumeOffset: bytes.length,
        },
      ]);
      expect(searched.bytes).toBeLessThanOrEqual(2 * bytes.length);
    },
  );

  it('never slices past the file or the chunk size', async () => {
    const { bytes } = TBB_BASES['length-overruns-file']();
    const { source, slices } = spySource(bytes);
    await collect(tbbReader.read(source, { chunkSize: 64 }));
    let next = 0;
    for (const [start, sliceEnd] of slices) {
      expect(start).toBe(next);
      expect(sliceEnd).toBeLessThanOrEqual(bytes.length);
      expect(sliceEnd - start).toBeLessThanOrEqual(64);
      next = sliceEnd;
    }
    expect(next).toBe(bytes.length);
  });

  it('claims no more than the file holds for a length near 4 GiB', async () => {
    const layout = tbbBase([R(0), R(1)]);
    const bytes = patchU32(
      layout.bytes,
      o(layout, 1) + MESSAGE_LENGTH_OFFSET,
      0xffffffff,
    );
    const { messages, anomalies } = await readTbb(bytes);
    expect(place(messages)).toEqual(expectRecords(layout, [0]));
    expect(anomalies).toEqual([
      {
        kind: 'record-exceeds-file',
        offset: o(layout, 1),
        resumeOffset: bytes.length,
      },
    ]);
  });

  it('reports an anomaly before the record it resumes at', async () => {
    const { bytes } = TBB_BASES['bad-record-magic']();
    const events: string[] = [];
    const messages = tbbReader.read(toBlob(bytes), {
      onAnomaly: () => events.push('anomaly'),
    });
    for await (const message of messages) {
      expect(message.length).toBeGreaterThan(0);
      events.push('message');
    }
    expect(events).toEqual(['message', 'anomaly', 'message', 'message']);
  });

  it('returns a fresh buffer of exactly length bytes', async () => {
    const { messages } = await readTbb(TBB_BASES.valid().bytes);
    for (const message of messages) {
      expect(message.bytes.byteLength).toBe(message.length);
      expect(message.bytes.buffer.byteLength).toBe(message.length);
    }
  });

  it('reports a file header cut short', async () => {
    const bytes = TBB_BASES.empty().bytes.slice(0, 100);
    const { messages, anomalies } = await readTbb(bytes);
    expect(messages).toEqual([]);
    expect(anomalies).toEqual([
      { kind: 'truncated-file-header', offset: 0, resumeOffset: 100 },
    ]);
  });

  it('reads no records from a file that ends at the file header', async () => {
    const { bytes } = TBB_BASES.empty();
    expect(bytes.length).toBe(TBB_FILE_HEADER_LENGTH);
    const { messages, anomalies } = await readTbb(bytes);
    expect(messages).toEqual([]);
    expect(anomalies).toEqual([]);
  });

  it('throws FormatError without the file magic', async () => {
    const [, mbox] = defined(
      [...MBOX_CASES].find(([name]) => !name.endsWith('.msf')),
      'an mbox case',
    );
    await expect(readTbb(mbox)).rejects.toBeInstanceOf(FormatError);
    await expect(
      readTbb(Uint8Array.of(0x20, 0x06, 0x79)),
    ).rejects.toBeInstanceOf(FormatError);
    await expect(readTbb(new Uint8Array(0))).rejects.toBeInstanceOf(
      FormatError,
    );
  });

  it('rejects an invalid chunk size', async () => {
    await expect(
      readTbb(TBB_BASES.valid().bytes, { chunkSize: 0 }),
    ).rejects.toBeInstanceOf(RangeError);
  });

  it('stops with the abort reason', async () => {
    const reason = new Error('stop');
    const controller = new AbortController();
    const messages = tbbReader.read(toBlob(TBB_BASES.valid().bytes), {
      signal: controller.signal,
    });
    const iterator = messages[Symbol.asyncIterator]();
    await iterator.next();
    controller.abort(reason);
    await expect(iterator.next()).rejects.toBe(reason);
  });
});
