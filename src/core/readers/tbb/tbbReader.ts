import { FormatError } from '../../errors';
import { readHead, type ByteSource } from '../../source/sourceTree';
import { ByteCursor } from '../byteCursor';
import {
  DEFAULT_CHUNK_SIZE,
  type MailboxReader,
  type RawMessage,
  type ReadOptions,
} from '../types';
import {
  TBB_FILE_HEADER_LENGTH,
  TBB_FILE_SIGNATURE,
  TBB_RECORD_MAGIC,
} from './magic';
import { RecordMagicFinder } from './recordMagicFinder';
import { flagsFromTbbStatus } from './status';

export type TbbAnomalyKind =
  | 'bad-file-header-length'
  | 'truncated-file-header'
  | 'bad-record-magic'
  | 'bad-record-header-length'
  | 'bad-record-length'
  | 'record-exceeds-file';

const FILE_SIGNATURE_LENGTH = TBB_FILE_SIGNATURE.length;
const HEADER_LENGTH_END = 6;
const HEADER_LENGTH_OFFSET = 4;
const RECEIVED_AT_OFFSET = 12;
const STATUS_OFFSET = 20;
const MESSAGE_LENGTH_OFFSET = 36;
const MIN_RECORD_HEADER_LENGTH = 40;
const RECORD_PEEK_LIMIT = 16 * 1024 * 1024;

const startsWith = (bytes: Uint8Array, prefix: Uint8Array) =>
  prefix.every((byte, i) => bytes[i] === byte);

async function* readTbb(
  source: ByteSource,
  { chunkSize = DEFAULT_CHUNK_SIZE, signal, onAnomaly }: ReadOptions = {},
): AsyncGenerator<RawMessage> {
  const cursor = new ByteCursor(source, { chunkSize, signal });
  const size = source.size;
  const magicFinder = new RecordMagicFinder();

  // Moves to the next record magic at or after `from`. Reports the anomaly with where reading resumes.
  async function resync(
    kind: TbbAnomalyKind,
    offset: number,
    from: number,
  ): Promise<boolean> {
    await cursor.skip(from - cursor.position);
    const found = await cursor.seek(TBB_RECORD_MAGIC);
    onAnomaly?.({ offset, kind, resumeOffset: found ?? size });
    return found !== undefined;
  }

  // A length is bad only when it provably ran into a following record, or is too large to check for that cheaply.
  async function isBadRecordLength(
    headerLength: number,
    length: number,
  ): Promise<boolean> {
    const recordLength = headerLength + length;
    const end = cursor.position + recordLength;
    if (end === size) return false;
    if (recordLength > RECORD_PEEK_LIMIT) {
      const next = await readHead(source.slice(end), TBB_RECORD_MAGIC.length);
      return !startsWith(next, TBB_RECORD_MAGIC);
    }
    const record = await cursor.peek(
      Math.min(recordLength + TBB_RECORD_MAGIC.length, size - cursor.position),
    );
    if (startsWith(record.subarray(recordLength), TBB_RECORD_MAGIC)) {
      return false;
    }
    // A magic that starts inside the message and straddles its end also marks the next record.
    return magicFinder.startsWithin(record, cursor.position, {
      from: cursor.position + headerLength,
      to: end,
    });
  }

  if (size < FILE_SIGNATURE_LENGTH) {
    throw new FormatError('Not a The Bat! message base');
  }
  const fileHead = await cursor.peek(Math.min(size, HEADER_LENGTH_END));
  if (!startsWith(fileHead, TBB_FILE_SIGNATURE)) {
    throw new FormatError('Not a The Bat! message base');
  }
  if (
    size >= HEADER_LENGTH_END &&
    new DataView(
      fileHead.buffer,
      fileHead.byteOffset,
      fileHead.byteLength,
    ).getUint16(HEADER_LENGTH_OFFSET, true) !== TBB_FILE_HEADER_LENGTH
  ) {
    if (
      !(await resync(
        'bad-file-header-length',
        HEADER_LENGTH_OFFSET,
        HEADER_LENGTH_END,
      ))
    ) {
      return;
    }
  } else if (size < TBB_FILE_HEADER_LENGTH) {
    onAnomaly?.({
      offset: 0,
      kind: 'truncated-file-header',
      resumeOffset: size,
    });
    return;
  } else {
    await cursor.skip(TBB_FILE_HEADER_LENGTH);
  }

  for (;;) {
    signal?.throwIfAborted();
    const offset = cursor.position;
    const remaining = size - offset;
    if (remaining === 0) return;

    const head = await cursor.peek(
      Math.min(remaining, MIN_RECORD_HEADER_LENGTH),
    );
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    let failure: TbbAnomalyKind | undefined;
    if (remaining < TBB_RECORD_MAGIC.length) failure = 'record-exceeds-file';
    else if (!startsWith(head, TBB_RECORD_MAGIC)) failure = 'bad-record-magic';
    else if (remaining < HEADER_LENGTH_END) failure = 'record-exceeds-file';
    else {
      const headerLength = view.getUint16(HEADER_LENGTH_OFFSET, true);
      if (headerLength < MIN_RECORD_HEADER_LENGTH) {
        failure = 'bad-record-header-length';
      } else if (headerLength > remaining) {
        failure = 'record-exceeds-file';
      } else {
        const length = view.getUint32(MESSAGE_LENGTH_OFFSET, true);
        if (headerLength + length > remaining) {
          failure = 'record-exceeds-file';
        } else if (await isBadRecordLength(headerLength, length)) {
          failure = 'bad-record-length';
        } else {
          const receivedAt = view.getUint32(RECEIVED_AT_OFFSET, true);
          const flags = flagsFromTbbStatus(view.getUint32(STATUS_OFFSET, true));
          await cursor.skip(headerLength);
          yield {
            offset: offset + headerLength,
            length,
            bytes: await cursor.read(length),
            flags,
            ...(receivedAt !== 0 && { receivedAt }),
          };
          continue;
        }
      }
    }
    if (!(await resync(failure, offset, offset + 1))) return;
  }
}

export const tbbReader: MailboxReader = {
  format: 'tbb',
  read: readTbb,
};
