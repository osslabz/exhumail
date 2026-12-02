// C0 and C1 controls, line separators, zero-width characters, the soft hyphen and the bidi marks,
// embeddings, overrides and isolates that disguise an extension.
const UNSAFE_FILENAME_CHARACTERS =
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;

// Reserved on Windows, and a path separator everywhere.
const RESERVED_FILENAME_CHARACTERS = /[\\/:*?"<>|]/g;

const EDGE_DOTS_AND_SPACES = /^[. ]+|[. ]+$/g;

// Keeps a long subject inside file system name limits; attachment names are never cut.
const EML_NAME_MAX_CODE_POINTS = 100;

/** NFC; strip control, bidi and invisible characters; `\ / : * ? " < > |` become `_`; whitespace runs become one space;
 *  leading and trailing dots and spaces trimmed. Returns '' when nothing is left. */
export function safeFilename(name: string | null): string {
  return (name ?? '')
    .normalize('NFC')
    .replace(UNSAFE_FILENAME_CHARACTERS, '')
    .replace(RESERVED_FILENAME_CHARACTERS, '_')
    .replace(/\s+/g, ' ')
    .replace(EDGE_DOTS_AND_SPACES, '');
}

/** `safeFilename(subject)` cut to 100 code points, never inside a surrogate pair, `message` when empty, then `.eml`. */
export function emlFilename(subject: string): string {
  const cut = [...safeFilename(subject)]
    .slice(0, EML_NAME_MAX_CODE_POINTS)
    .join('')
    .replace(EDGE_DOTS_AND_SPACES, '');
  return `${cut || 'message'}.eml`;
}
