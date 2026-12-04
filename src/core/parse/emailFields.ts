import PostalMime from 'postal-mime';
import type { Address, Attachment, Email, Mailbox } from 'postal-mime';
import { MessageParseError } from '../errors';
import { parseMailDate, plausibleDate, receivedDate } from './mailDate';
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

function* headerDates(
  headers: Email['headers'],
): Generator<number | undefined> {
  const date = headers.find(({ key }) => key === 'date');
  if (date !== undefined) yield parseMailDate(date.value);
  for (const { key, value } of headers) {
    if (key === 'received') yield receivedDate(value);
  }
}

/** Unix seconds: the first plausible date of the Date header, then of each Received header. */
export function dateOf(email: Email): number | undefined {
  for (const seconds of headerDates(email.headers)) {
    const plausible = plausibleDate(seconds);
    if (plausible !== undefined) return plausible;
  }
  return undefined;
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
