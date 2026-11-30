import { describe, expect, it } from 'vitest';
import { sniffMailboxFormat } from '../../../../src/core/archive/sniff';
import { TBB_FILE_MAGIC } from '../../../../src/core/readers/tbb/magic';
import {
  TBB_FILE_HEADER_LENGTH,
  TBB_RECORD_HEADER_LENGTH,
  tbbFile,
  tbiFile,
} from '../../../../scripts/fixtures/tbb';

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
    expect(data.getUint32(at + 36, true)).toBe(messages[0].message.length);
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
