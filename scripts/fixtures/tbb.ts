// Node type stripping can't resolve extensionless imports, so this only works while magic.ts has no imports.
import {
  TBB_FILE_HEADER_LENGTH,
  TBB_FILE_MAGIC,
  TBB_RECORD_MAGIC,
} from '../../src/core/readers/tbb/magic.ts';
import { elementAt } from '../../src/core/indexedAccess.ts';
import {
  FIXTURE_MESSAGES,
  latin1,
  messageBytes,
  plainMessage,
} from './mboxCases.ts';

export { TBB_FILE_HEADER_LENGTH };
export const TBB_RECORD_HEADER_LENGTH = 0x30;

const TBI_MAGIC = Uint8Array.of(
  0x01,
  0x01,
  0x47,
  0x19,
  0xa4,
  0x00,
  0x00,
  0x00,
  0x00,
  0x00,
  0x00,
  0x00,
);

const HEADER_LENGTH_OFFSET = 4;
const RECEIVED_AT_OFFSET = 12;
const FLAGS_OFFSET = 20;
const MESSAGE_LENGTH_OFFSET = 36;
const TBI_COUNT_OFFSET = 12;

export interface TbbMessage {
  receivedAt: number;
  flags: number;
  /** Raw RFC 822 text with CRLF line breaks. */
  message: string;
}

const encoder = new TextEncoder();

export interface TbbRecordSpec {
  message: Uint8Array;
  receivedAt?: number;
  flags?: number;
  headerLength?: number;
}

export type TbbItem = TbbRecordSpec | { garbage: Uint8Array };

export interface TbbRecordLayout {
  offset: number;
  messageOffset: number;
  messageLength: number;
}

export interface TbbLayout {
  bytes: Uint8Array<ArrayBuffer>;
  /** The records as built, before any patch. */
  records: readonly TbbRecordLayout[];
}

function recordHeader({
  message,
  receivedAt = 0,
  flags = 0,
  headerLength = TBB_RECORD_HEADER_LENGTH,
}: TbbRecordSpec): Uint8Array {
  const header = new Uint8Array(headerLength);
  const view = new DataView(header.buffer);
  header.set(TBB_RECORD_MAGIC, 0);
  view.setUint16(HEADER_LENGTH_OFFSET, headerLength, true);
  view.setUint32(RECEIVED_AT_OFFSET, receivedAt, true);
  view.setUint32(FLAGS_OFFSET, flags, true);
  view.setUint32(MESSAGE_LENGTH_OFFSET, message.length, true);
  return header;
}

export function tbbBase(items: readonly TbbItem[]): TbbLayout {
  const parts: Uint8Array[] = [];
  const records: TbbRecordLayout[] = [];
  let offset = TBB_FILE_HEADER_LENGTH;
  for (const item of items) {
    if ('garbage' in item) {
      parts.push(item.garbage);
      offset += item.garbage.length;
      continue;
    }
    const header = recordHeader(item);
    records.push({
      offset,
      messageOffset: offset + header.length,
      messageLength: item.message.length,
    });
    parts.push(header, item.message);
    offset += header.length + item.message.length;
  }
  const bytes = new Uint8Array(offset);
  bytes.set(TBB_FILE_MAGIC, 0);
  let at = TBB_FILE_HEADER_LENGTH;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return { bytes, records };
}

export function tbbFile(messages: readonly TbbMessage[]): Uint8Array {
  return tbbBase(
    messages.map(({ message, receivedAt, flags }) => ({
      message: encoder.encode(message),
      receivedAt,
      flags,
    })),
  ).bytes;
}

export function patchU16(
  bytes: Uint8Array,
  offset: number,
  value: number,
): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes);
  new DataView(copy.buffer).setUint16(offset, value, true);
  return copy;
}

export function patchU32(
  bytes: Uint8Array,
  offset: number,
  value: number,
): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes);
  new DataView(copy.buffer).setUint32(offset, value, true);
  return copy;
}

const R = (i: number): TbbRecordSpec => ({
  message: plainMessage({ subject: `Record ${i}` }),
  receivedAt: 1_000_000_000 + i,
  flags: 2,
});

const GARBAGE = Uint8Array.from({ length: 37 }, (_, i) => (i * 7 + 3) & 0xff);

const CARRIER = messageBytes(
  ['Subject: carrier', '', latin1('\x21\x09\x70\x19' + 'A'.repeat(64))],
  'crlf',
);

function validRecord(
  message: Uint8Array,
  flags: number,
  receivedAt: number,
): TbbRecordSpec {
  return { message, flags, receivedAt };
}

function patched(
  items: readonly TbbItem[],
  patch: (layout: TbbLayout) => Uint8Array<ArrayBuffer>,
): TbbLayout {
  const layout = tbbBase(items);
  return { bytes: patch(layout), records: layout.records };
}

function cut(
  items: readonly TbbItem[],
  length: (layout: TbbLayout) => number,
): TbbLayout {
  return patched(items, (layout) => layout.bytes.slice(0, length(layout)));
}

export const CORRUPT_BASES = [
  'bad-record-magic',
  'length-overruns-file',
  'truncated-tail',
  'truncated-record-header',
  'garbage-between-records',
  'record-header-too-short',
  'bad-file-header-length',
  'fake-magic-after-bad-magic',
] as const;

export type TbbBaseName =
  | 'valid'
  | 'nul-in-message'
  | 'magic-in-message'
  | 'record-header-0x40'
  | 'empty'
  | (typeof CORRUPT_BASES)[number];

export const TBB_BASES: Readonly<Record<TbbBaseName, () => TbbLayout>> = {
  valid: () =>
    tbbBase([
      validRecord(plainMessage({ subject: 'Bat unread' }), 0, 1106309614),
      validRecord(FIXTURE_MESSAGES.raw8bitLatin1(), 2, 883613263),
      validRecord(FIXTURE_MESSAGES.multipartAttachmentsCid(), 18, 1000000000),
      validRecord(plainMessage({ subject: 'Bat answered' }), 6, 1000000060),
      validRecord(plainMessage({ subject: 'Bat flagged' }), 66, 1000000120),
      validRecord(plainMessage({ subject: 'Bat forwarded' }), 130, 1000000180),
      validRecord(plainMessage({ subject: 'Bat deleted' }), 3, 1000000240),
      validRecord(FIXTURE_MESSAGES.escapedFrom(), 2, 0),
    ]),
  'nul-in-message': () =>
    tbbBase([
      { message: FIXTURE_MESSAGES.nulInBody(), flags: 2 },
      { message: plainMessage({ subject: 'After NUL' }) },
    ]),
  'magic-in-message': () =>
    tbbBase([
      R(0),
      {
        message: messageBytes(
          ['Subject: magic inside', '', latin1('x\x21\x09\x70\x19\x00y')],
          'crlf',
        ),
        receivedAt: 1000000300,
      },
      R(2),
    ]),
  'record-header-0x40': () =>
    tbbBase([R(0), { ...R(1), headerLength: 0x40 }, R(2)]),
  empty: () => tbbBase([]),
  'bad-record-magic': () =>
    patched([R(0), R(1), R(2), R(3)], ({ bytes, records }) =>
      patchU32(bytes, elementAt(records, 1).offset, 0),
    ),
  'length-overruns-file': () =>
    patched([R(0), R(1), R(2), R(3)], ({ bytes, records }) =>
      patchU32(
        bytes,
        elementAt(records, 2).offset + MESSAGE_LENGTH_OFFSET,
        0xfffffff0,
      ),
    ),
  'truncated-tail': () =>
    cut(
      [R(0), R(1), R(2)],
      ({ records }) =>
        elementAt(records, 2).offset + TBB_RECORD_HEADER_LENGTH + 10,
    ),
  'truncated-record-header': () =>
    cut([R(0), R(1), R(2)], ({ records }) => elementAt(records, 2).offset + 20),
  'garbage-between-records': () =>
    tbbBase([
      R(0),
      { garbage: GARBAGE },
      R(1),
      { garbage: latin1('\x21\x09\x70junk') },
      R(2),
    ]),
  'record-header-too-short': () =>
    patched([R(0), R(1), R(2)], ({ bytes, records }) =>
      patchU16(
        bytes,
        elementAt(records, 1).offset + HEADER_LENGTH_OFFSET,
        0x10,
      ),
    ),
  'bad-file-header-length': () =>
    patched([R(0), R(1), R(2)], ({ bytes }) =>
      patchU16(bytes, HEADER_LENGTH_OFFSET, 0x0c00),
    ),
  'fake-magic-after-bad-magic': () =>
    patched(
      [R(0), { message: CARRIER, receivedAt: 1000000301 }, R(2), R(3)],
      ({ bytes, records }) => patchU32(bytes, elementAt(records, 1).offset, 0),
    ),
};

export function tbiFile(messageCount: number): Uint8Array {
  const file = new Uint8Array(TBI_COUNT_OFFSET + 4);
  file.set(TBI_MAGIC, 0);
  new DataView(file.buffer).setUint32(TBI_COUNT_OFFSET, messageCount, true);
  return file;
}
