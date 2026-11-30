const GREATER_THAN = 0x3e;
const FROM_SPACE = [0x46, 0x72, 0x6f, 0x6d, 0x20];
const LINE_FEED = 0x0a;

function startsWithFromSpace(bytes: Uint8Array, offset: number): boolean {
  return FROM_SPACE.every((byte, index) => bytes[offset + index] === byte);
}

/** Undoes mboxrd escaping: a line matching `>+From ` loses one `>`. */
export function unescapeMboxrdFrom(bytes: Uint8Array): Uint8Array {
  const escapedLineStarts: number[] = [];
  let lineStart = 0;
  while (lineStart < bytes.length) {
    let afterQuotes = lineStart;
    while (bytes[afterQuotes] === GREATER_THAN) {
      afterQuotes += 1;
    }
    if (afterQuotes > lineStart && startsWithFromSpace(bytes, afterQuotes)) {
      escapedLineStarts.push(lineStart);
    }
    const lineFeed = bytes.indexOf(LINE_FEED, afterQuotes);
    lineStart = lineFeed === -1 ? bytes.length : lineFeed + 1;
  }
  if (escapedLineStarts.length === 0) {
    return bytes;
  }

  const result = new Uint8Array(bytes.length - escapedLineStarts.length);
  let copiedUpTo = 0;
  let written = 0;
  for (const start of escapedLineStarts) {
    result.set(bytes.subarray(copiedUpTo, start), written);
    written += start - copiedUpTo;
    copiedUpTo = start + 1;
  }
  result.set(bytes.subarray(copiedUpTo), written);
  return result;
}
