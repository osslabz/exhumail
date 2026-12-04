import { FormatError } from '../../errors';
import type { ByteSource } from '../../source/sourceTree';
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
import { flagsFromTbbStatus } from './status';

export type TbbAnomalyKind =
  | 'bad-file-header-length'
  | 'truncated-file-header'
  | 'bad-record-magic'
  | 'bad-record-header-length'
  | 'record-exceeds-file';

const FILE_SIGNATURE_LENGTH = TBB_FILE_SIGNATURE.length;
const HEADER_LENGTH_END = 6;
const HEADER_LENGTH_OFFSET = 4;
const RECEIVED_AT_OFFSET = 12;
const STATUS_OFFSET = 20;
const MESSAGE_LENGTH_OFFSET = 36;
const MIN_RECORD_HEADER_LENGTH = 40;

const startsWith = (bytes: Uint8Array, prefix: Uint8Array) =>
  prefix.every((byte, i) => bytes[i] === byte);

async function* readTbb(
  source: ByteSource,
  { chunkSize = DEFAULT_CHUNK_SIZE, signal, onAnomaly }: ReadOptions = {},
): AsyncGenerator<RawMessage> {
  const cursor = new ByteCursor(source, { chunkSize, signal });
  const size = source.size;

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
