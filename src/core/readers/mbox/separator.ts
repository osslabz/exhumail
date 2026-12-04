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

const startsWithFromSpace = (line: Uint8Array) =>
  line.length >= FROM_SPACE.length &&
  FROM_SPACE.every((byte, index) => line[index] === byte);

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

/** The date of a line `isMboxSeparatorBytes` accepted; asctime carries no zone, so it reads as UTC. */
export function mboxSeparatorDate(line: Uint8Array): number | undefined {
  const date = SEPARATOR_DATE.exec(lineText(line))?.[1];
  return date === undefined ? undefined : parseMailDate(date);
}
