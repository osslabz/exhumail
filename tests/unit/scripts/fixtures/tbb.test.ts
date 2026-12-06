import { describe, expect, it } from 'vitest';
import { sniffMailboxFormat } from '../../../../src/core/archive/sniff';
import { elementAt } from '../../../../src/core/indexedAccess';
import { TBB_FILE_MAGIC } from '../../../../src/core/readers/tbb/magic';
import { FIXTURE_SETS } from '../../../../scripts/fixtures/archiveTrees';
import {
  messageBytes,
  plainMessage,
} from '../../../../scripts/fixtures/mboxCases';
import {
  CORRUPT_BASES,
  patchU16,
  patchU32,
  TBB_BASES,
  TBB_FILE_HEADER_LENGTH,
  TBB_RECORD_HEADER_LENGTH,
  tbbBase,
  tbbFile,
  tbiFile,
  type TbbBaseName,
  type TbbItem,
  type TbbLayout,
} from '../../../../scripts/fixtures/tbb';
import { defined } from '../../../shared/defined';

const messages = [
  { receivedAt: 1254396225, flags: 1, message: 'Subject: a\r\n\r\nfirst\r\n' },
  {
    receivedAt: 1254396300,
    flags: 4,
    message: 'Subject: b\r\n\r\nsecond message\r\n',
  },
];

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

describe('tbbFile', () => {
  const bytes = tbbFile(messages);

  it('writes the file magic and puts the first record at 0x0C08', () => {
    expect(TBB_FILE_HEADER_LENGTH).toBe(0x0c08);
    expect(bytes.subarray(0, TBB_FILE_MAGIC.length)).toEqual(TBB_FILE_MAGIC);
    expect(
      bytes.subarray(TBB_FILE_MAGIC.length, 0x0c08).every((b) => b === 0),
    ).toBe(true);
    expect(Array.from(bytes.subarray(0x0c08, 0x0c0c))).toEqual([
      0x21, 0x09, 0x70, 0x19,
    ]);
  });

  it('each record header carries magic, header length 0x30, time, flags and message length', () => {
    const data = view(bytes);
    const at = 0x0c08;
    expect(TBB_RECORD_HEADER_LENGTH).toBe(0x30);
    expect(data.getUint16(at + 4, true)).toBe(0x30);
    expect(data.getUint32(at + 12, true)).toBe(1254396225);
    expect(data.getUint32(at + 20, true)).toBe(1);
    expect(data.getUint32(at + 36, true)).toBe(
      elementAt(messages, 0).message.length,
    );
  });

  it('records chain to the exact end of the file', () => {
    const data = view(bytes);
    let at = 0x0c08;
    for (const { message, receivedAt, flags } of messages) {
      expect(Array.from(bytes.subarray(at, at + 4))).toEqual([
        0x21, 0x09, 0x70, 0x19,
      ]);
      expect(data.getUint32(at + 12, true)).toBe(receivedAt);
      expect(data.getUint32(at + 20, true)).toBe(flags);
      expect(data.getUint32(at + 36, true)).toBe(message.length);
      at += 0x30 + data.getUint32(at + 36, true);
    }
    expect(at).toBe(bytes.length);
  });

  it('sniffMailboxFormat recognises the output as tbb', () => {
    expect(sniffMailboxFormat(bytes)).toBe('tbb');
  });
});

describe('tbiFile', () => {
  it('writes the count at offset 12', () => {
    const bytes = tbiFile(3);
    expect(bytes.length).toBe(16);
    expect(Array.from(bytes.subarray(0, 12))).toEqual([
      0x01, 0x01, 0x47, 0x19, 0xa4, 0x00, 0, 0, 0, 0, 0, 0,
    ]);
    expect(view(bytes).getUint32(12, true)).toBe(3);
  });
});

const INTACT_BASES = [
  'valid',
  'nul-in-message',
  'magic-in-message',
  'record-header-0x40',
  'empty',
] as const satisfies readonly TbbBaseName[];

const RECORD_MAGIC = [0x21, 0x09, 0x70, 0x19];

function containsRecordMagic(bytes: Uint8Array): boolean {
  for (let at = 0; at + 4 <= bytes.length; at += 1) {
    if (RECORD_MAGIC.every((byte, i) => bytes[at + i] === byte)) return true;
  }
  return false;
}

function record(i: number) {
  return {
    message: plainMessage({ subject: `Record ${i}` }),
    receivedAt: 1_000_000_000 + i,
    flags: 2,
  };
}

function offsets(layout: TbbLayout): number[] {
  return layout.records.map((r) => r.offset);
}

describe('tbbBase', () => {
  it.each(INTACT_BASES)('chains every record of %s', (name) => {
    const layout = TBB_BASES[name]();
    const data = view(layout.bytes);
    const visited: number[] = [];
    let at = TBB_FILE_HEADER_LENGTH;
    while (at < layout.bytes.length) {
      visited.push(at);
      at += data.getUint16(at + 4, true) + data.getUint32(at + 36, true);
    }
    expect(visited).toEqual(offsets(layout));
    expect(at).toBe(layout.bytes.length);
  });

  it('reports message offsets and lengths', () => {
    const messageA = plainMessage({ subject: 'A' });
    const messageB = plainMessage({ subject: 'B' });
    const { bytes, records } = tbbBase([
      { message: messageA },
      { garbage: Uint8Array.of(1, 2, 3) },
      { message: messageB, headerLength: 0x40 },
    ]);
    expect(records).toHaveLength(2);
    for (const [i, message] of [messageA, messageB].entries()) {
      const { messageOffset, messageLength } = elementAt(records, i);
      expect(messageLength).toBe(message.length);
      expect(
        bytes.subarray(messageOffset, messageOffset + messageLength),
      ).toEqual(message);
    }
    expect(elementAt(records, 1).messageOffset).toBe(
      elementAt(records, 1).offset + 0x40,
    );
  });

  it('writes receivedAt, flags and defaults', () => {
    const { bytes, records } = tbbBase([
      { message: Uint8Array.of(65), receivedAt: 7, flags: 66 },
      { message: Uint8Array.of(66) },
    ]);
    const data = view(bytes);
    expect(data.getUint32(elementAt(records, 0).offset + 12, true)).toBe(7);
    expect(data.getUint32(elementAt(records, 0).offset + 20, true)).toBe(66);
    expect(data.getUint32(elementAt(records, 1).offset + 12, true)).toBe(0);
    expect(data.getUint32(elementAt(records, 1).offset + 20, true)).toBe(0);
    expect(data.getUint16(elementAt(records, 1).offset + 4, true)).toBe(
      TBB_RECORD_HEADER_LENGTH,
    );
  });

  it('writes a 0x40 header padded with zeros', () => {
    const { bytes, records } = TBB_BASES['record-header-0x40']();
    const at = elementAt(records, 1).offset;
    expect(view(bytes).getUint16(at + 4, true)).toBe(0x40);
    expect(bytes.subarray(at + 40, at + 64).every((b) => b === 0)).toBe(true);
    expect(elementAt(records, 1).messageOffset).toBe(at + 0x40);
  });

  it('garbage items contain no record magic', () => {
    const { bytes, records } = TBB_BASES['garbage-between-records']();
    const first =
      elementAt(records, 0).messageOffset + elementAt(records, 0).messageLength;
    const garbage = bytes.subarray(first, elementAt(records, 1).offset);
    expect(Array.from(garbage)).toEqual(
      Array.from({ length: 37 }, (_, i) => (i * 7 + 3) & 0xff),
    );
    expect(containsRecordMagic(garbage)).toBe(false);
    const second =
      elementAt(records, 1).messageOffset + elementAt(records, 1).messageLength;
    const junk = bytes.subarray(second, elementAt(records, 2).offset);
    expect(junk).toHaveLength(7);
    expect(containsRecordMagic(junk)).toBe(false);
  });

  it('writes just the file header for no items', () => {
    const { bytes, records } = TBB_BASES.empty();
    expect(bytes).toHaveLength(TBB_FILE_HEADER_LENGTH);
    expect(records).toEqual([]);
  });
});

describe('patchU16 and patchU32', () => {
  it('write little-endian into a copy', () => {
    const original = new Uint8Array(8);
    const patched16 = patchU16(original, 2, 0x1234);
    const patched32 = patchU32(original, 4, 0x89abcdef);
    expect(Array.from(patched16)).toEqual([0, 0, 0x34, 0x12, 0, 0, 0, 0]);
    expect(Array.from(patched32)).toEqual([0, 0, 0, 0, 0xef, 0xcd, 0xab, 0x89]);
    expect(original.every((b) => b === 0)).toBe(true);
  });
});

describe('corrupt bases', () => {
  const items: TbbItem[] = [0, 1, 2, 3].map(record);
  const carrier = messageBytes(
    [
      'Subject: carrier',
      '',
      Uint8Array.from([
        0x21,
        0x09,
        0x70,
        0x19,
        ...new Array<number>(64).fill(0x41),
      ]),
    ],
    'crlf',
  );

  const expected: Record<(typeof CORRUPT_BASES)[number], () => Uint8Array> = {
    'bad-record-magic': () => {
      const { bytes, records } = tbbBase(items.slice(0, 4));
      return patchU32(bytes, elementAt(records, 1).offset, 0);
    },
    'length-overruns-file': () => {
      const { bytes, records } = tbbBase(items.slice(0, 4));
      return patchU32(bytes, elementAt(records, 2).offset + 36, 0xfffffff0);
    },
    'truncated-tail': () => {
      const { bytes, records } = tbbBase(items.slice(0, 3));
      return bytes.subarray(0, elementAt(records, 2).offset + 0x30 + 10);
    },
    'truncated-record-header': () => {
      const { bytes, records } = tbbBase(items.slice(0, 3));
      return bytes.subarray(0, elementAt(records, 2).offset + 20);
    },
    'garbage-between-records': () =>
      tbbBase([
        elementAt(items, 0),
        {
          garbage: Uint8Array.from(
            { length: 37 },
            (_, i) => (i * 7 + 3) & 0xff,
          ),
        },
        elementAt(items, 1),
        { garbage: Uint8Array.of(0x21, 0x09, 0x70, 0x6a, 0x75, 0x6e, 0x6b) },
        elementAt(items, 2),
      ]).bytes,
    'record-header-too-short': () => {
      const { bytes, records } = tbbBase(items.slice(0, 3));
      return patchU16(bytes, elementAt(records, 1).offset + 4, 0x10);
    },
    'bad-file-header-length': () =>
      patchU16(tbbBase(items.slice(0, 3)).bytes, 4, 0x0c00),
    'fake-magic-after-bad-magic': () => {
      const { bytes, records } = tbbBase([
        elementAt(items, 0),
        { message: carrier, receivedAt: 1_000_000_301 },
        elementAt(items, 2),
        elementAt(items, 3),
      ]);
      return patchU32(bytes, elementAt(records, 1).offset, 0);
    },
  };

  it.each(CORRUPT_BASES)('patches %s as specified', (name) => {
    expect(TBB_BASES[name]().bytes).toEqual(expected[name]());
  });

  it('fake-magic-after-bad-magic hides a record magic inside the swallowed message', () => {
    const { bytes, records } = TBB_BASES['fake-magic-after-bad-magic']();
    const { messageOffset, messageLength } = elementAt(records, 1);
    expect(
      containsRecordMagic(
        bytes.subarray(messageOffset, messageOffset + messageLength),
      ),
    ).toBe(true);
  });
});

describe('TBB_BASES', () => {
  it('has the 13 named bases', () => {
    expect(Object.keys(TBB_BASES).sort()).toEqual(
      [...INTACT_BASES, ...CORRUPT_BASES].sort(),
    );
  });

  it.each(Object.keys(TBB_BASES) as TbbBaseName[])(
    'builds %s identically twice',
    (name) => {
      expect(TBB_BASES[name]()).toEqual(TBB_BASES[name]());
    },
  );

  it('the valid base holds eight records with the specified flags and times', () => {
    const { bytes, records } = TBB_BASES.valid();
    const data = view(bytes);
    expect(
      records.map((r) => [
        data.getUint32(r.offset + 20, true),
        data.getUint32(r.offset + 12, true),
      ]),
    ).toEqual([
      [0, 1106309614],
      [2, 883613263],
      [18, 1000000000],
      [6, 1000000060],
      [66, 1000000120],
      [130, 1000000180],
      [3, 1000000240],
      [2, 0],
    ]);
  });
});

describe('thebat-cases fixture set', () => {
  const tree = defined(
    FIXTURE_SETS['thebat-cases'],
    'the thebat-cases fixture set',
  );

  it('lays out the files', () => {
    expect([...tree.keys()]).toEqual([
      'valid/MESSAGES.v20180429-1a2b3c4d.tbb',
      'valid/MESSAGES.v20180429-5e6f7a8b.tbi',
      'nul-in-message/MESSAGES.tbb',
      'magic-in-message/MESSAGES.tbb',
      'record-header-0x40/MESSAGES.tbb',
      'empty/MESSAGES.tbb',
      ...CORRUPT_BASES.map((name) => `corrupt/${name}/MESSAGES.tbb`),
    ]);
  });

  it('the valid set carries its .tbi count', () => {
    const tbi = tree.get('valid/MESSAGES.v20180429-5e6f7a8b.tbi');
    expect(view(defined(tbi, 'the .tbi file')).getUint32(12, true)).toBe(8);
  });

  it('holds the base bytes', () => {
    expect(tree.get('valid/MESSAGES.v20180429-1a2b3c4d.tbb')).toEqual(
      TBB_BASES.valid().bytes,
    );
    expect(tree.get('corrupt/truncated-tail/MESSAGES.tbb')).toEqual(
      TBB_BASES['truncated-tail']().bytes,
    );
  });

  it('contains no address outside example.com or example.org', () => {
    const decoder = new TextDecoder('latin1');
    for (const [path, bytes] of tree) {
      const addresses =
        decoder.decode(bytes).match(/[\w.+-]+@[\w.-]+\.[a-z]+/gi) ?? [];
      for (const address of addresses) {
        expect(address, path).toMatch(/@example\.(com|org)$/);
      }
    }
  });
});
