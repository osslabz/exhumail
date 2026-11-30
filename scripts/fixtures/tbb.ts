// Node type stripping can't resolve extensionless imports, so this only works while magic.ts has no imports.
import { TBB_FILE_MAGIC } from '../../src/core/readers/tbb/magic.ts';

export const TBB_FILE_HEADER_LENGTH = 0x0c08;
export const TBB_RECORD_HEADER_LENGTH = 0x30;

const RECORD_MAGIC = Uint8Array.of(0x21, 0x09, 0x70, 0x19);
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

function recordHeader(message: TbbMessage, messageLength: number): Uint8Array {
  const header = new Uint8Array(TBB_RECORD_HEADER_LENGTH);
  const view = new DataView(header.buffer);
  header.set(RECORD_MAGIC, 0);
  view.setUint16(HEADER_LENGTH_OFFSET, TBB_RECORD_HEADER_LENGTH, true);
  view.setUint32(RECEIVED_AT_OFFSET, message.receivedAt, true);
  view.setUint32(FLAGS_OFFSET, message.flags, true);
  view.setUint32(MESSAGE_LENGTH_OFFSET, messageLength, true);
  return header;
}

export function tbbFile(messages: readonly TbbMessage[]): Uint8Array {
  const bodies = messages.map((message) => encoder.encode(message.message));
  const size =
    TBB_FILE_HEADER_LENGTH +
    bodies.reduce(
      (sum, body) => sum + TBB_RECORD_HEADER_LENGTH + body.length,
      0,
    );
  const file = new Uint8Array(size);
  file.set(TBB_FILE_MAGIC, 0);
  let offset = TBB_FILE_HEADER_LENGTH;
  messages.forEach((message, i) => {
    file.set(recordHeader(message, bodies[i].length), offset);
    file.set(bodies[i], offset + TBB_RECORD_HEADER_LENGTH);
    offset += TBB_RECORD_HEADER_LENGTH + bodies[i].length;
  });
  return file;
}

export function tbiFile(messageCount: number): Uint8Array {
  const file = new Uint8Array(TBI_COUNT_OFFSET + 4);
  file.set(TBI_MAGIC, 0);
  new DataView(file.buffer).setUint32(TBI_COUNT_OFFSET, messageCount, true);
  return file;
}
