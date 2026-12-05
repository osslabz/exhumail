import { parseMailDate } from '../../parse/mailDate';

const WEEKDAY = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)';
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
const SEPARATOR = new RegExp(
  `^From (?:$|\\S+ +${WEEKDAY} ${MONTH} +\\d{1,2} \\d{1,2}:\\d{2}(?::\\d{2})?(?: |$))`,
);
const SEPARATOR_DATE = /^From \S+ (.*)$/;

/** `line` is one line without its line break. */
export function isMboxSeparator(line: string): boolean {
  return SEPARATOR.test(line);
}

const FROM_SPACE = [0x46, 0x72, 0x6f, 0x6d, 0x20];
const LF = 0x0a;
const CR = 0x0d;

export function startsWithFromSpace(bytes: Uint8Array, offset = 0): boolean {
  return (
    bytes.length - offset >= FROM_SPACE.length &&
    FROM_SPACE.every((byte, index) => bytes[offset + index] === byte)
  );
}

function withoutLineBreak(line: Uint8Array): Uint8Array {
  if (line.at(-1) !== LF) return line;
  return line.subarray(0, line.at(-2) === CR ? -2 : -1);
}

// Latin-1 keeps every byte as one char, so non-ASCII sender tokens still match \S.
function lineText(line: Uint8Array): string {
  let text = '';
  for (const byte of withoutLineBreak(line)) text += String.fromCharCode(byte);
  return text;
}

/** `line` holds the raw bytes of one line, with or without its line break. */
export function isMboxSeparatorBytes(line: Uint8Array): boolean {
  // Most body lines fail here, so no string is built for them.
  if (!startsWithFromSpace(line)) return false;
  return isMboxSeparator(lineText(line));
}

/** `line` is `From ` and nothing else but its line break: the IMAP offline-store form. */
export function isBareMboxSeparatorBytes(line: Uint8Array): boolean {
  const content = withoutLineBreak(line);
  return content.length === FROM_SPACE.length && startsWithFromSpace(content);
}

const COLON = 0x3a;
const SPACE = 0x20;
const TAB = 0x09;

const isFieldNameByte = (byte: number | undefined) =>
  byte !== undefined && byte >= 0x21 && byte <= 0x7e && byte !== COLON;

/** `line` starts with a header field name and its colon (RFC 5322 ftext, whitespace allowed before the colon). */
export function isHeaderFieldBytes(line: Uint8Array): boolean {
  let at = 0;
  while (isFieldNameByte(line[at])) at += 1;
  if (at === 0) return false;
  while (line[at] === SPACE || line[at] === TAB) at += 1;
  return line[at] === COLON;
}

/** The date of a line `isMboxSeparatorBytes` accepted; asctime carries no zone, so it reads as UTC. */
export function mboxSeparatorDate(line: Uint8Array): number | undefined {
  const date = SEPARATOR_DATE.exec(lineText(line))?.[1];
  return date === undefined ? undefined : parseMailDate(date);
}
