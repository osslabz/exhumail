export type MboxSeparatorDialect = 'dash-date' | 'bare' | 'token';
export type Eol = 'lf' | 'crlf';

export interface MboxEntry {
  dialect: MboxSeparatorDialect;
  eol: Eol;
  envelopeDate: Date;
  /** Written by the `token` dialect only. */
  envelopeSender?: string;
  /** Raw RFC 822 text with `\n` line breaks. */
  message: string;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
const DEFAULT_ENVELOPE_SENDER = 'sender@example.org';

const encoder = new TextEncoder();

export const MORK_HEADER = encoder.encode(
  '// <!-- <mdb:mork:z v="1.4"/> -->\n',
);

export function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(
    parts.reduce((sum, part) => sum + part.length, 0),
  );
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function pad2(value: number, fill: string): string {
  return String(value).padStart(2, fill);
}

function asctime(date: Date): string {
  const time = [date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()]
    .map((part) => pad2(part, '0'))
    .join(':');
  return [
    WEEKDAYS[date.getUTCDay()],
    MONTHS[date.getUTCMonth()],
    pad2(date.getUTCDate(), ' '),
    time,
    date.getUTCFullYear(),
  ].join(' ');
}

function separatorLine(entry: MboxEntry): string {
  switch (entry.dialect) {
    case 'bare':
      return 'From ';
    case 'dash-date':
      return `From - ${asctime(entry.envelopeDate)}`;
    case 'token':
      return `From ${entry.envelopeSender ?? DEFAULT_ENVELOPE_SENDER} ${asctime(entry.envelopeDate)}`;
  }
}

export function simpleMessage(spec: {
  from: string;
  to: string;
  subject: string;
  date: Date;
  messageId: string;
  body: string;
}): string {
  const date = spec.date.toUTCString().replace('GMT', '+0000');
  return [
    `From: ${spec.from}`,
    `To: ${spec.to}`,
    `Subject: ${spec.subject}`,
    `Date: ${date}`,
    `Message-ID: ${spec.messageId}`,
    '',
    spec.body,
    '',
  ].join('\n');
}

export function mboxFile(entries: readonly MboxEntry[]): Uint8Array {
  const text = entries
    .map((entry) => {
      const lineBreak = entry.eol === 'crlf' ? '\r\n' : '\n';
      const message = entry.message.replaceAll('\n', lineBreak);
      return `${separatorLine(entry)}${lineBreak}${message}${lineBreak}`;
    })
    .join('');
  return encoder.encode(text);
}
