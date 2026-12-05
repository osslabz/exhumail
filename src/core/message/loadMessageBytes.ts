import { describeError } from '../errors';
import { contentHash, type HashFunction } from '../parse/contentHash';
import { messageContent } from '../parse/messageContent';
import type { ByteSource } from '../source/sourceTree';
import type {
  StoredLocation,
  StoredMessageLocations,
} from './messageLocations';

/** Resolves to `undefined` when the file isn't available in this session. */
export type OpenMailboxFile = (path: string) => Promise<ByteSource | undefined>;

export type LoadedMessageBytes =
  | {
      kind: 'loaded';
      raw: Uint8Array<ArrayBuffer>;
      /** `raw` as the sender wrote it, the input of the content hash. */
      bytes: Uint8Array;
      location: StoredLocation;
    }
  | { kind: 'files-unavailable' }
  | { kind: 'stale' }
  | { kind: 'unreadable'; reason: string };

type LocationOutcome =
  | Extract<LoadedMessageBytes, { kind: 'loaded' }>
  | { kind: 'unavailable' }
  | { kind: 'stale' }
  | { kind: 'unreadable'; reason: string };

async function tryLocation(
  stored: StoredMessageLocations,
  location: StoredLocation,
  openSource: OpenMailboxFile,
  hash: HashFunction,
): Promise<LocationOutcome> {
  try {
    const source = await openSource(location.path);
    if (source === undefined) return { kind: 'unavailable' };
    const end = location.offset + location.length;
    if (end > source.size) return { kind: 'stale' };
    const raw = new Uint8Array(
      await source.slice(location.offset, end).arrayBuffer(),
    );
    const bytes = messageContent(raw, location.format);
    if ((await contentHash(bytes, hash)) !== stored.contentHash) {
      return { kind: 'stale' };
    }
    return { kind: 'loaded', raw, bytes, location };
  } catch (error) {
    // The browser refuses to read a file snapshot whose file changed since it was taken.
    // NotReadableError also covers lock and permission failures, which therefore read as stale.
    if (error instanceof Error && error.name === 'NotReadableError') {
      return { kind: 'stale' };
    }
    return { kind: 'unreadable', reason: describeError(error) };
  }
}

/** Tries the locations in order and returns the first whose bytes still hash to the stored value. */
export async function loadMessageBytes(
  stored: StoredMessageLocations,
  openSource: OpenMailboxFile,
  hash: HashFunction,
): Promise<LoadedMessageBytes> {
  let unreadable: { kind: 'unreadable'; reason: string } | undefined;
  let stale = false;
  for (const location of stored.locations) {
    const outcome = await tryLocation(stored, location, openSource, hash);
    if (outcome.kind === 'loaded') return outcome;
    if (outcome.kind === 'unreadable') unreadable ??= outcome;
    if (outcome.kind === 'stale') stale = true;
  }
  if (unreadable !== undefined) return unreadable;
  return stale ? { kind: 'stale' } : { kind: 'files-unavailable' };
}
