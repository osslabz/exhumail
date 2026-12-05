import type { MessageView } from '../../core/parse/readMessage';

import { safeFilename } from './safeFilename';

export interface AttachmentDownload {
  filename: string;
  size: number;
  content: Uint8Array<ArrayBuffer>;
}

/** Related parts are shown inside the HTML body, so they are listed only when there is none. */
export function attachmentDownloads(
  message: MessageView,
): AttachmentDownload[] {
  const listed = message.attachments.filter(
    ({ related }) => !related || message.html === undefined,
  );
  return listed.map(({ filename, size, content }, index) => ({
    filename: safeFilename(filename) || `attachment-${index + 1}`,
    size,
    content,
  }));
}
