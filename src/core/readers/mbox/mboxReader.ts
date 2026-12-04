import type { ByteSource } from '../../source/sourceTree';
import { scanLines, type ScannedLine } from '../lineScanner';
import {
  DEFAULT_CHUNK_SIZE,
  type MailboxReader,
  type RawMessage,
  type ReadOptions,
} from '../types';
import { flagsFromMozillaStatus } from './mozillaStatus';
import {
  isBareMboxSeparatorBytes,
  isHeaderFieldBytes,
  isMboxSeparatorBytes,
  mboxSeparatorDate,
} from './separator';

export type MboxAnomalyKind = 'missing-leading-separator';

const LF = 0x0a;
const CR = 0x0d;
const MOZILLA_STATUS_NAME = 'x-mozilla-status:';

const isBlankLine = (line: Uint8Array) =>
  (line.length === 1 && line[0] === LF) ||
  (line.length === 2 && line[0] === CR && line[1] === LF);

function mozillaStatusValue(line: Uint8Array): string | undefined {
  if (line.length < MOZILLA_STATUS_NAME.length) return undefined;
  for (let index = 0; index < MOZILLA_STATUS_NAME.length; index += 1) {
    const byte = line[index];
    if (
      byte === undefined ||
      (byte | 0x20) !== MOZILLA_STATUS_NAME.charCodeAt(index)
    ) {
      return undefined;
    }
  }
  return new TextDecoder('latin1').decode(
    line.subarray(MOZILLA_STATUS_NAME.length),
  );
}

class PendingMessage {
  private readonly lines: Uint8Array[] = [];
  private length = 0;
  private inHeaders = true;
  private status: string | undefined;

  constructor(
    private readonly offset: number,
    private readonly receivedAt: number | undefined,
  ) {}

  add(line: Uint8Array): void {
    this.lines.push(line);
    this.length += line.length;
    if (!this.inHeaders) return;
    if (isBlankLine(line)) this.inHeaders = false;
    else this.status ??= mozillaStatusValue(line);
  }

  // One allocation per message; the line views would otherwise pin their chunks.
  finish(): RawMessage {
    const bytes = new Uint8Array(this.length);
    let at = 0;
    for (const line of this.lines) {
      bytes.set(line, at);
      at += line.length;
    }
    return {
      offset: this.offset,
      length: this.length,
      bytes,
      flags: flagsFromMozillaStatus(this.status),
      ...(this.receivedAt !== undefined && { receivedAt: this.receivedAt }),
    };
  }
}

async function* readMbox(
  source: ByteSource,
  { chunkSize = DEFAULT_CHUNK_SIZE, signal, onAnomaly }: ReadOptions = {},
): AsyncGenerator<RawMessage> {
  let pending: PendingMessage | undefined;
  // Unescaped bodies may hold a bare `From ` line, so it splits only before a header.
  let heldBareSeparator: ScannedLine | undefined;

  function* startMessage(separator: ScannedLine): Generator<RawMessage> {
    if (pending) {
      yield pending.finish();
      signal?.throwIfAborted();
    }
    pending = new PendingMessage(
      separator.offset + separator.bytes.length,
      mboxSeparatorDate(separator.bytes),
    );
  }

  function addContent({ offset, bytes }: ScannedLine): void {
    if (pending) {
      pending.add(bytes);
    } else if (offset === 0) {
      // Content without a message lies before the first separator; report it once.
      onAnomaly?.({ offset: 0, kind: 'missing-leading-separator' });
    }
  }

  for await (const line of scanLines(source, { chunkSize, signal })) {
    if (heldBareSeparator) {
      if (isHeaderFieldBytes(line.bytes)) {
        yield* startMessage(heldBareSeparator);
      } else {
        addContent(heldBareSeparator);
      }
      heldBareSeparator = undefined;
    }
    if (isBareMboxSeparatorBytes(line.bytes)) heldBareSeparator = line;
    else if (isMboxSeparatorBytes(line.bytes)) yield* startMessage(line);
    else addContent(line);
  }
  if (heldBareSeparator) addContent(heldBareSeparator);
  if (pending) yield pending.finish();
}

export const mboxReader: MailboxReader = {
  format: 'mbox',
  read: readMbox,
};
