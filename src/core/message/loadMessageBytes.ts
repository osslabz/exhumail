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

// Chromium and WebKit fail a read of a changed picked file with these; a lock, a denial or a gone file fails alike.
const CHANGED_FILE_ERRORS = new Set(['NotReadableError', 'NotFoundError']);

type LocationOutcome =
  | Extract<LoadedMessageBytes, { kind: 'loaded' }>
  | { kind: 'unavailable' }
  | { kind: 'stale' }
  | { kind: 'unreadable'; reason: string };

async function tryLocation(
  stored: StoredMessageLocations,
  location: StoredLocation,
  openMailboxFile: OpenMailboxFile,
  hash: HashFunction,
): Promise<LocationOutcome> {
  try {
    const source = await openMailboxFile(location.path);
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
    if (error instanceof Error && CHANGED_FILE_ERRORS.has(error.name)) {
      return { kind: 'stale' };
    }
    return { kind: 'unreadable', reason: describeError(error) };
  }
}

/** Tries the locations in order and returns the first whose bytes still hash to the stored value. */
export async function loadMessageBytes(
  stored: StoredMessageLocations,
  openMailboxFile: OpenMailboxFile,
  hash: HashFunction,
): Promise<LoadedMessageBytes> {
  let unreadable: { kind: 'unreadable'; reason: string } | undefined;
  let stale = false;
  for (const location of stored.locations) {
    const outcome = await tryLocation(stored, location, openMailboxFile, hash);
    if (outcome.kind === 'loaded') return outcome;
    if (outcome.kind === 'unreadable') unreadable ??= outcome;
    if (outcome.kind === 'stale') stale = true;
  }
  if (unreadable !== undefined) return unreadable;
  return stale ? { kind: 'stale' } : { kind: 'files-unavailable' };
}
