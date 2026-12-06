const BYTES = '\\d+(?:\\.\\d)? (?:B|kB|MB|GB)';
// Anchored at the end and after the subject's colon, so the folder path before it never matches.
const COUNTS = new RegExp(
  `: (\\d+ of \\d+ mailbox(?:es)?, \\d+ messages?, ${BYTES} of ${BYTES})$`,
);

/** The counts of an `index-progress` text without the folder path it names; undefined for any other text. */
export function progressCounts(text: string): string | undefined {
  return COUNTS.exec(text.trim())?.[1];
}
