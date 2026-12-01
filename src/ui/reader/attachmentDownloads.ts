import type { MessageView } from '../../core/parse/readMessage';

// C0 and C1 controls, line separators, zero-width characters, the soft hyphen and the bidi marks,
// embeddings, overrides and isolates that disguise an extension.
const UNSAFE_FILENAME_CHARACTERS =
  // eslint-disable-next-line no-control-regex -- matching control characters is the point
  /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;

function cleanFilename(filename: string | null): string {
  return filename?.replace(UNSAFE_FILENAME_CHARACTERS, '').trim() ?? '';
}

export interface AttachmentDownload {
  filename: string;
  size: number;
  blob: Blob;
}

/** Related parts are shown inside the HTML body, so they are listed only when there is none. */
export function attachmentDownloads(
  message: MessageView,
): AttachmentDownload[] {
  const listed = message.attachments.filter(
    ({ related }) => !related || message.html === undefined,
  );
  return listed.map(({ filename, size, content }, index) => ({
    filename: cleanFilename(filename) || `attachment-${index + 1}`,
    size,
    blob: new Blob([content], { type: 'application/octet-stream' }),
  }));
}
