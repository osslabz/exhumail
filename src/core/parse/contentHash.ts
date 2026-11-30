export type HashFunction = (
  data: Uint8Array<ArrayBuffer>,
) => Promise<ArrayBuffer>;

const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const SPACE = 0x20;
const TAB = 0x09;
const COLON = 0x3a;

const DROPPED_FIELD_NAMES = new Set([
  'status',
  'x-status',
  'x-keywords',
  'x-uid',
  'x-uidl',
  'x-account-key',
]);
const HEADER_NAME_DECODER = new TextDecoder('latin1');
const DROPPED_FIELD_PREFIX = 'x-mozilla-';

function isBlank(byte: number | undefined): boolean {
  return byte === SPACE || byte === TAB;
}

function isDroppedField(
  bytes: Uint8Array,
  start: number,
  end: number,
): boolean {
  let nameEnd = bytes.subarray(0, end).indexOf(COLON, start);
  if (nameEnd === -1) return false;
  while (nameEnd > start && isBlank(bytes[nameEnd - 1])) nameEnd--;
  const name = HEADER_NAME_DECODER.decode(
    bytes.subarray(start, nameEnd),
  ).toLowerCase();
  return DROPPED_FIELD_NAMES.has(name) || name.startsWith(DROPPED_FIELD_PREFIX);
}

/**
 * The bytes whose hash identifies a mail across folders and profiles: the top
 * header block loses mbox and client bookkeeping fields, line endings become LF
 * and trailing whitespace goes.
 */
export function normalisedHashInput(
  bytes: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const output = new Uint8Array(bytes.length);
  let written = 0;
  let inHeaders = true;
  let droppingField = false;
  let lineStart = 0;
  while (lineStart < bytes.length) {
    const lineFeed = bytes.indexOf(LINE_FEED, lineStart);
    const lineEnd = lineFeed === -1 ? bytes.length : lineFeed;
    let contentEnd = lineEnd;
    if (contentEnd > lineStart && bytes[contentEnd - 1] === CARRIAGE_RETURN) {
      contentEnd--;
    }
    if (inHeaders) {
      if (contentEnd === lineStart) {
        inHeaders = false;
      } else if (!isBlank(bytes[lineStart])) {
        droppingField = isDroppedField(bytes, lineStart, contentEnd);
      }
    }
    if (!(inHeaders && droppingField)) {
      while (contentEnd > lineStart && isBlank(bytes[contentEnd - 1])) {
        contentEnd--;
      }
      output.set(bytes.subarray(lineStart, contentEnd), written);
      written += contentEnd - lineStart;
      if (lineFeed !== -1) output[written++] = LINE_FEED;
    }
    lineStart = lineEnd + 1;
  }
  while (written > 0) {
    const last = output[written - 1];
    if (!isBlank(last) && last !== LINE_FEED && last !== CARRIAGE_RETURN) break;
    written--;
  }
  return output.subarray(0, written);
}

export async function contentHash(
  bytes: Uint8Array,
  hash: HashFunction,
): Promise<string> {
  const digest = await hash(normalisedHashInput(bytes));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}
