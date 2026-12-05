import { elementAt } from '../../src/core/indexedAccess.ts';
import {
  SEPARATORS,
  messageBytes,
  rawMboxFile,
} from '../fixtures/mboxCases.ts';
import type { Eol } from '../fixtures/mbox.ts';

export const GENERATOR_VERSION = 1;

export interface SyntheticArchiveOptions {
  messages: number;
  seed: number;
}

export interface SyntheticMailbox {
  path: string;
  folderPath: string;
  messages: number;
  bytes: Uint8Array<ArrayBuffer>;
}

export const MAILBOX_COUNT = 20;

const FIRST_NAMES = [
  ['Jürgen', 'juergen'],
  ['Anna', 'anna'],
  ['Peter', 'peter'],
  ['Maria', 'maria'],
  ['Thomas', 'thomas'],
  ['Sabine', 'sabine'],
  ['Michael', 'michael'],
  ['Julia', 'julia'],
  ['Stefan', 'stefan'],
  ['Claudia', 'claudia'],
  ['Andreas', 'andreas'],
  ['Petra', 'petra'],
  ['Markus', 'markus'],
  ['Monika', 'monika'],
  ['Daniel', 'daniel'],
  ['Laura', 'laura'],
  ['Felix', 'felix'],
  ['Katrin', 'katrin'],
  ['Lukas', 'lukas'],
  ['Heike', 'heike'],
] as const;

const LAST_NAMES = [
  ['Müller', 'mueller'],
  ['Schmidt', 'schmidt'],
  ['Schneider', 'schneider'],
  ['Fischer', 'fischer'],
  ['Weber', 'weber'],
  ['Meyer', 'meyer'],
  ['Wagner', 'wagner'],
  ['Becker', 'becker'],
  ['Hoffmann', 'hoffmann'],
  ['Koch', 'koch'],
] as const;

const SENDERS = FIRST_NAMES.flatMap(([first, firstAscii]) =>
  LAST_NAMES.map(([last, lastAscii]) => ({
    name: `${first} ${last}`,
    address: `${firstAscii}.${lastAscii}@example.com`,
  })),
);

const SUBJECT_VOCABULARY_SIZE = 400;
const BODY_VOCABULARY_SIZE = 4000;
const NAMED_SUBJECT_WORDS = [
  'Stromrechnung',
  'Wasserrechnung',
  'Jahresabrechnung',
  'Terminbestätigung',
  'Rechnung',
  'Termin',
  'quarterly',
  'report',
  'invoice',
  'meeting',
  'urgent',
  'Einladung',
  'Angebot',
  'Bestellung',
  'Lieferung',
  'Vertrag',
  'schedule',
  'budget',
  'review',
  'project',
  'update',
  'agenda',
  'reminder',
  'payment',
];

const CONSONANTS = 'bdfghklmnprstvwz';
const VOWELS = 'aeiou';
const SYLLABLES = [...CONSONANTS].flatMap((consonant) =>
  [...VOWELS].map((vowel) => consonant + vowel),
);

/** The index written in base 80 as syllables, so words are pronounceable and never contain "from". */
function syllableWord(index: number, syllables: number): string {
  let word = '';
  let rest = index;
  for (let position = 0; position < syllables; position += 1) {
    word += SYLLABLES[rest % SYLLABLES.length];
    rest = Math.floor(rest / SYLLABLES.length);
  }
  return word;
}

const SUBJECT_WORDS = [
  ...NAMED_SUBJECT_WORDS,
  ...Array.from(
    { length: SUBJECT_VOCABULARY_SIZE - NAMED_SUBJECT_WORDS.length },
    (_, index) => syllableWord(index, 3),
  ),
];
const BODY_WORDS = Array.from({ length: BODY_VOCABULARY_SIZE }, (_, index) =>
  syllableWord(index, 2),
);

/** Share of body words drawn from the subject vocabulary. */
const SUBJECT_WORD_IN_BODY = 0.001;
const ATTACHMENT_RATE = 0.1;
const HTML_ONLY_RATE = 0.05;
const DUPLICATE_RATE = 0.02;
const STATUS_CUMULATIVE = [
  [0.7, '0001'],
  [0.9, '0000'],
  [0.95, '0005'],
  [1, '0009'],
] as const;
const MIN_ATTACHMENT_BYTES = 10_000;
const MAX_ATTACHMENT_BYTES = 200_000;
const FIRST_DATE_SECONDS = Date.UTC(2005, 0, 1) / 1000;
const LAST_DATE_SECONDS = Date.UTC(2024, 11, 31, 23, 59, 59) / 1000;
const BASE64_LINE_LENGTH = 76;
const ENCODED_WORD_CHUNK_BYTES = 30;
const DUPLICATE_POOL_SIZE = 200;
const BOUNDARY = 'bench-boundary';

type Random = () => number;

function mulberry32(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

class Prng {
  private readonly random: Random;

  constructor(random: Random) {
    this.random = random;
  }

  unit(): number {
    return this.random();
  }

  int(minInclusive: number, maxInclusive: number): number {
    return (
      minInclusive +
      Math.floor(this.random() * (maxInclusive - minInclusive + 1))
    );
  }

  pick<T>(items: readonly T[]): T {
    return elementAt(items, Math.floor(this.random() * items.length));
  }

  chance(probability: number): boolean {
    return this.random() < probability;
  }

  /** Favours the head of the list, as word frequencies do. */
  pickSkewed<T>(items: readonly T[]): T {
    return elementAt(items, Math.floor(this.random() ** 2 * items.length));
  }

  bytes(length: number): Uint8Array {
    const result = new Uint8Array(length);
    for (let index = 0; index < length; index += 4) {
      const word = Math.floor(this.random() * 4294967296);
      for (let shift = 0; shift < 4 && index + shift < length; shift += 1) {
        result[index + shift] = (word >>> (shift * 8)) & 0xff;
      }
    }
    return result;
  }
}

function isAscii(text: string): boolean {
  return /^[\x20-\x7e]*$/.test(text);
}

/** RFC 2047 encoded words, split so that no word is cut inside a character and spaces survive. */
export function encodeHeaderText(text: string): string {
  if (isAscii(text)) return text;
  const words = text.split(' ');
  const chunks: string[] = [];
  let current = '';
  words.forEach((word, index) => {
    const piece = index < words.length - 1 ? `${word} ` : word;
    if (
      current !== '' &&
      Buffer.byteLength(current + piece) > ENCODED_WORD_CHUNK_BYTES
    ) {
      chunks.push(current);
      current = '';
    }
    current += piece;
  });
  chunks.push(current);
  return chunks
    .map(
      (chunk) => `=?UTF-8?B?${Buffer.from(chunk, 'utf8').toString('base64')}?=`,
    )
    .join(' ');
}

function formatAddress(sender: (typeof SENDERS)[number]): string {
  return `${encodeHeaderText(sender.name)} <${sender.address}>`;
}

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  for (let start = 0; start < text.length; start += width) {
    lines.push(text.slice(start, start + width));
  }
  return lines;
}

class MessageFactory {
  private counter = 0;
  private readonly gen: Prng;
  private readonly seed: number;

  constructor(gen: Prng, seed: number) {
    this.gen = gen;
    this.seed = seed;
  }

  /** The message's lines without line breaks. */
  build(boxNumber: number): string[] {
    const { gen } = this;
    this.counter += 1;
    const sender = gen.pick(SENDERS);
    const recipients = Array.from({ length: gen.int(1, 3) }, () =>
      formatAddress(gen.pick(SENDERS)),
    );
    const subject = Array.from({ length: gen.int(3, 8) }, () =>
      gen.pick(SUBJECT_WORDS),
    ).join(' ');
    const date = new Date(
      gen.int(FIRST_DATE_SECONDS, LAST_DATE_SECONDS) * 1000,
    ).toUTCString();
    return [
      `From: ${formatAddress(sender)}`,
      `To: ${recipients.join(', ')}`,
      `Subject: ${encodeHeaderText(subject)}`,
      `Date: ${date}`,
      `Message-ID: <${this.seed}.${boxNumber}.${this.counter}@example.com>`,
      `X-Mozilla-Status: ${this.status()}`,
      'MIME-Version: 1.0',
      ...this.content(),
    ];
  }

  private status(): string {
    const roll = this.gen.unit();
    const entry = STATUS_CUMULATIVE.find(([limit]) => roll < limit);
    if (!entry) throw new Error(`No status covers the roll ${roll}.`);
    return entry[1];
  }

  private bodyLines(): string[] {
    const { gen } = this;
    return Array.from({ length: gen.int(20, 120) }, () =>
      Array.from({ length: gen.int(8, 14) }, () =>
        gen.chance(SUBJECT_WORD_IN_BODY)
          ? gen.pick(SUBJECT_WORDS)
          : gen.pickSkewed(BODY_WORDS),
      ).join(' '),
    );
  }

  private content(): string[] {
    const { gen } = this;
    const roll = gen.unit();
    const body = this.bodyLines();
    if (roll < ATTACHMENT_RATE) return this.withAttachment(body);
    if (roll < ATTACHMENT_RATE + HTML_ONLY_RATE) {
      return [
        'Content-Type: text/html; charset=utf-8',
        'Content-Transfer-Encoding: 8bit',
        '',
        '<html><body>',
        ...body.map((line) => `<p>${line}</p>`),
        '</body></html>',
      ];
    }
    return [
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      ...body,
    ];
  }

  private withAttachment(body: string[]): string[] {
    const { gen } = this;
    const filename = `${gen.pickSkewed(BODY_WORDS)}-${this.counter}.pdf`;
    const encoded = Buffer.from(
      gen.bytes(gen.int(MIN_ATTACHMENT_BYTES, MAX_ATTACHMENT_BYTES)),
    ).toString('base64');
    return [
      `Content-Type: multipart/mixed; boundary="${BOUNDARY}"`,
      '',
      `--${BOUNDARY}`,
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      ...body,
      `--${BOUNDARY}`,
      `Content-Type: application/pdf; name="${filename}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename="${filename}"`,
      '',
      ...wrap(encoded, BASE64_LINE_LENGTH),
      `--${BOUNDARY}--`,
    ];
  }
}

function boxName(boxNumber: number): string {
  return `Box-${String(boxNumber).padStart(2, '0')}`;
}

/** Box-01 is odd and uses CRLF, Box-02 uses LF. */
function boxEol(boxNumber: number): Eol {
  return boxNumber % 2 === 0 ? 'lf' : 'crlf';
}

/** One mailbox at a time, so memory stays bounded however many messages are asked for. */
export function* syntheticMailboxes({
  messages,
  seed,
}: SyntheticArchiveOptions): Generator<SyntheticMailbox> {
  if (!Number.isInteger(messages) || messages < MAILBOX_COUNT) {
    throw new RangeError(
      `messages must be an integer of at least ${MAILBOX_COUNT}, got ${messages}`,
    );
  }
  const gen = new Prng(mulberry32(seed));
  const factory = new MessageFactory(gen, seed);
  const duplicatePool: string[][] = [];
  let originalsSeen = 0;
  const duplicateRate = (DUPLICATE_RATE * MAILBOX_COUNT) / (MAILBOX_COUNT - 1);

  for (let boxNumber = 1; boxNumber <= MAILBOX_COUNT; boxNumber += 1) {
    const count =
      Math.floor(messages / MAILBOX_COUNT) +
      (boxNumber <= messages % MAILBOX_COUNT ? 1 : 0);
    const eol = boxEol(boxNumber);
    const originals: string[][] = [];
    const entries = Array.from({ length: count }, () => {
      const duplicate =
        duplicatePool.length > 0 && gen.chance(duplicateRate)
          ? gen.pick(duplicatePool)
          : undefined;
      const lines = duplicate ?? factory.build(boxNumber);
      if (duplicate === undefined) originals.push(lines);
      return {
        separator: SEPARATORS.dash,
        message: messageBytes(lines, eol),
        eol,
      };
    });
    for (const lines of originals) {
      originalsSeen += 1;
      if (duplicatePool.length < DUPLICATE_POOL_SIZE) {
        duplicatePool.push(lines);
      } else {
        const slot = gen.int(0, originalsSeen - 1);
        if (slot < DUPLICATE_POOL_SIZE) duplicatePool[slot] = lines;
      }
    }
    yield {
      path: `Mail/Local Folders/Inbox.sbd/${boxName(boxNumber)}`,
      folderPath: `Mail/Local Folders/Inbox/${boxName(boxNumber)}`,
      messages: count,
      bytes: rawMboxFile(entries),
    };
  }
}
