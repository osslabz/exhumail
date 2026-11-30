import PostalMime from 'postal-mime';
import type { Address, Attachment, Email, Mailbox } from 'postal-mime';
import { MessageParseError } from '../errors';
import type {
  AddressRole,
  AttachmentInfo,
  ParsedAddress,
} from './parseMessage';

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

/** Takes the bytes `messageContent` returns. */
export async function parseEmail(bytes: Uint8Array): Promise<Email> {
  try {
    return await PostalMime.parse(bytes);
  } catch (error) {
    throw new MessageParseError('Could not parse the message', {
      cause: error,
    });
  }
}

/** From, to, cc, bcc in that order, groups flattened. */
export function addressesOf(email: Email): ParsedAddress[] {
  return [
    ...toParsedAddresses('from', email.from === undefined ? [] : [email.from]),
    ...toParsedAddresses('to', email.to),
    ...toParsedAddresses('cc', email.cc),
    ...toParsedAddresses('bcc', email.bcc),
  ];
}

/** Unix seconds. */
export function dateOf(email: Email): number | undefined {
  const milliseconds =
    email.date === undefined ? Number.NaN : Date.parse(email.date);
  return Number.isNaN(milliseconds)
    ? undefined
    : Math.floor(milliseconds / 1000);
}

export function attachmentInfoOf(attachment: Attachment): AttachmentInfo {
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
