import { mboxReader } from '../../../src/core/readers/mbox/mboxReader';
import type {
  MailboxReader,
  RawMessage,
  ReadOptions,
  ReaderAnomaly,
} from '../../../src/core/readers/types';
import { collect } from './collect';

// Fixture builders return Uint8Array<ArrayBufferLike>, which Blob's typing rejects.
export function toBlob(bytes: Uint8Array): Blob {
  return new Blob([bytes.slice()]);
}

export async function readAllWith(
  reader: MailboxReader,
  bytes: Uint8Array,
  options: ReadOptions = {},
): Promise<{ messages: RawMessage[]; anomalies: ReaderAnomaly[] }> {
  const anomalies: ReaderAnomaly[] = [];
  const messages = await collect(
    reader.read(toBlob(bytes), {
      ...options,
      onAnomaly: (anomaly) => anomalies.push(anomaly),
    }),
  );
  return { messages, anomalies };
}

export const readAll = (bytes: Uint8Array, options: ReadOptions = {}) =>
  readAllWith(mboxReader, bytes, options);
