import type { Email } from 'postal-mime';
import {
  addressesOf,
  attachmentInfoOf,
  dateOf,
  parseEmail,
} from './emailFields';
import { htmlToText } from './htmlToText';

/** UTF-16 code units; the spec's "64 KB". */
export const BODY_TEXT_LIMIT = 65_536;

export type AddressRole = 'from' | 'to' | 'cc' | 'bcc';

export interface ParsedAddress {
  role: AddressRole;
  name: string;
  email: string;
}

export interface AttachmentInfo {
  filename: string | null;
  mimeType: string;
  size: number;
  contentId?: string;
  related: boolean;
}

export interface ParsedMessage {
  /** As postal-mime returns it, angle brackets kept. */
  messageId?: string;
  /** Unix seconds. */
  date?: number;
  subject: string;
  from?: { name: string; email: string };
  /** From, to, cc, bcc in that order, groups flattened. */
  addresses: ParsedAddress[];
  bodyText: string;
  attachments: AttachmentInfo[];
  /** Some attachment is not a related inline resource. */
  hasAttachment: boolean;
}

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function cutBodyText(text: string): string {
  if (text.length <= BODY_TEXT_LIMIT) {
    return text;
  }
  const end = isHighSurrogate(text.charCodeAt(BODY_TEXT_LIMIT - 1))
    ? BODY_TEXT_LIMIT - 1
    : BODY_TEXT_LIMIT;
  return text.slice(0, end);
}

function bodyTextOf(email: Email): string {
  const text =
    email.text !== undefined && email.text.trim() !== ''
      ? email.text
      : htmlToText(email.html ?? '');
  return cutBodyText(text.trim());
}

function toParsedMessage(email: Email): ParsedMessage {
  const addresses = addressesOf(email);
  const attachments = email.attachments.map(attachmentInfoOf);
  const parsed: ParsedMessage = {
    subject: email.subject ?? '',
    addresses,
    bodyText: bodyTextOf(email),
    attachments,
    hasAttachment: attachments.some(({ related }) => !related),
  };
  if (email.messageId !== undefined) {
    parsed.messageId = email.messageId;
  }
  const date = dateOf(email);
  if (date !== undefined) {
    parsed.date = date;
  }
  const from = addresses.find(({ role }) => role === 'from');
  if (from !== undefined) {
    parsed.from = { name: from.name, email: from.email };
  }
  return parsed;
}

/** Takes the bytes `messageContent` returns. */
export async function parseMessage(bytes: Uint8Array): Promise<ParsedMessage> {
  return toParsedMessage(await parseEmail(bytes));
}
