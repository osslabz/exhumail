import type { Attachment } from 'postal-mime';
import {
  addressesOf,
  attachmentInfoOf,
  dateOf,
  parseEmail,
} from './emailFields';
import type { AttachmentInfo, ParsedAddress } from './parseMessage';

export interface ViewAttachment extends AttachmentInfo {
  content: Uint8Array<ArrayBuffer>;
}

export interface MessageView {
  subject: string;
  /** Unix seconds. */
  date?: number;
  addresses: ParsedAddress[];
  html?: string;
  text?: string;
  attachments: ViewAttachment[];
}

function contentBytes(content: Attachment['content']): Uint8Array<ArrayBuffer> {
  return typeof content === 'string'
    ? new TextEncoder().encode(content)
    : new Uint8Array(content);
}

/** Takes the bytes `messageContent` returns. Bodies are neither capped nor sanitized. */
export async function readMessage(bytes: Uint8Array): Promise<MessageView> {
  const email = await parseEmail(bytes);
  const view: MessageView = {
    subject: email.subject ?? '',
    addresses: addressesOf(email),
    attachments: email.attachments.map((attachment) => ({
      ...attachmentInfoOf(attachment),
      content: contentBytes(attachment.content),
    })),
  };
  const date = dateOf(email);
  if (date !== undefined) {
    view.date = date;
  }
  if (email.html !== undefined) {
    view.html = email.html;
  }
  if (email.text !== undefined) {
    view.text = email.text;
  }
  return view;
}
