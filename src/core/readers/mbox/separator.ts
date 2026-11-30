const WEEKDAY = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)';
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)';
const SEPARATOR = new RegExp(
  `^From (?:$|\\S+ +${WEEKDAY} ${MONTH} +\\d{1,2} \\d{1,2}:\\d{2}(?::\\d{2})?(?: |$))`,
);

/** `line` is one line without its line break. */
export function isMboxSeparator(line: string): boolean {
  return SEPARATOR.test(line);
}

/** `line` holds the raw bytes of one line without its line break. */
export function isMboxSeparatorBytes(line: Uint8Array): boolean {
  // Latin-1 keeps every byte as one char, so non-ASCII sender tokens still match \S.
  let text = '';
  for (const byte of line) text += String.fromCharCode(byte);
  return isMboxSeparator(text);
}
