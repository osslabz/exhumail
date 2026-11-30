import PostalMime from 'postal-mime';
import type { Address, Attachment, Email, Mailbox } from 'postal-mime';
import { MessageParseError } from '../errors';
import { htmlToText } from './htmlToText';
import { unescapeMboxrdFrom } from './unescapeFrom';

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
  /** Some attachment is not referenced from the HTML body. */
  hasAttachment: boolean;
}

export interface ParseOptions {
  /** True for mbox (mboxrd escaping), false for raw RFC 822 such as tbb. */
  unescapeFrom: boolean;
}

function flattenMailboxes(address: Address): Mailbox[] {
  return address.group === undefined ? [address] : address.group;
}

function toParsedAddresses(
  role: AddressRole,
  addresses: readonly Address[] | undefined,
): ParsedAddress[] {
  return (addresses ?? [])
    .flatMap(flattenMailboxes)
    .filter((mailbox) => mailbox.name !== '' || mailbox.address !== '')
    .map(({ name, address }) => ({ role, name, email: address }));
}

function contentSize(content: Attachment['content']): number {
  return typeof content === 'string' ? content.length : content.byteLength;
}

function toAttachmentInfo(attachment: Attachment): AttachmentInfo {
  const info: AttachmentInfo = {
    filename: attachment.filename,
    mimeType: attachment.mimeType,
    size: contentSize(attachment.content),
    related: attachment.related === true,
  };
  if (attachment.contentId !== undefined) {
    info.contentId = attachment.contentId;
  }
  return info;
}

function toUnixSeconds(date: string | undefined): number | undefined {
  const milliseconds = date === undefined ? Number.NaN : Date.parse(date);
  return Number.isNaN(milliseconds)
    ? undefined
    : Math.floor(milliseconds / 1000);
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
  const addresses = [
    ...toParsedAddresses('from', email.from === undefined ? [] : [email.from]),
    ...toParsedAddresses('to', email.to),
    ...toParsedAddresses('cc', email.cc),
    ...toParsedAddresses('bcc', email.bcc),
  ];
  const attachments = email.attachments.map(toAttachmentInfo);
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
  const date = toUnixSeconds(email.date);
  if (date !== undefined) {
    parsed.date = date;
  }
  const from = addresses.find(({ role }) => role === 'from');
  if (from !== undefined) {
    parsed.from = { name: from.name, email: from.email };
  }
  return parsed;
}

export async function parseMessage(
  bytes: Uint8Array,
  options: ParseOptions,
): Promise<ParsedMessage> {
  const input = options.unescapeFrom ? unescapeMboxrdFrom(bytes) : bytes;
  try {
    return toParsedMessage(await PostalMime.parse(input));
  } catch (error) {
    throw new MessageParseError('Could not parse the message', {
      cause: error,
    });
  }
}
