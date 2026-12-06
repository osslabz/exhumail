import { describe, expect, it } from 'vitest';
import { elementAt } from '../../../../../src/core/indexedAccess';
import { contentHash } from '../../../../../src/core/parse/contentHash';
import { messageContent } from '../../../../../src/core/parse/messageContent';
import {
  parseMessage,
  type ParsedMessage,
} from '../../../../../src/core/parse/parseMessage';
import { UNKNOWN_FLAGS } from '../../../../../src/core/readers/mbox/mozillaStatus';
import type {
  MessageFlags,
  RawMessage,
  ReaderAnomaly,
} from '../../../../../src/core/readers/types';
import {
  MBOX_CASES,
  NON_SEPARATOR_FROM_LINES,
  largeMessageMbox,
} from '../../../../../scripts/fixtures/mboxCases';
import { defined } from '../../../../shared/defined';
import { readAll } from '../../../helpers/readAll';
import { sha256 } from '../../../helpers/sha256';

interface CaseResult {
  raw: RawMessage[];
  parsed: ParsedMessage[];
  hashes: string[];
  anomalies: ReaderAnomaly[];
}

const known = (set: Partial<MessageFlags> = {}): MessageFlags => ({
  ...UNKNOWN_FLAGS,
  known: true,
  ...set,
});

const lines = (text: string) =>
  text.split(/\r?\n/).map((line) => line.trimEnd());

async function run(bytes: Uint8Array): Promise<CaseResult> {
  const { messages, anomalies } = await readAll(bytes);
  const contents = messages.map(({ bytes }) => messageContent(bytes, 'mbox'));
  const parsed = await Promise.all(
    contents.map((content) => parseMessage(content)),
  );
  const hashes = await Promise.all(
    contents.map((content) => contentHash(content, sha256)),
  );
  return { raw: messages, parsed, hashes, anomalies };
}

const catalog: [string, Uint8Array][] = [
  ...[...MBOX_CASES].filter(([name]) => !name.endsWith('.msf')),
  ['large-message', largeMessageMbox()],
];

const expectations: Record<
  string,
  { count: number; check?: (result: CaseResult) => void }
> = {
  'separator-dash-date': {
    count: 3,
    check: ({ raw }) => {
      expect(raw.every(({ flags }) => flags.read)).toBe(true);
    },
  },
  'separator-bare-crlf': {
    count: 3,
    check: ({ raw }) => {
      expect(raw.every(({ flags }) => !flags.known)).toBe(true);
    },
  },
  'separator-token': { count: 3 },
  'separator-mixed': { count: 4 },
  'eol-crlf-separator-lf-headers': {
    count: 2,
    check: ({ parsed }) => {
      expect(parsed.every(({ subject }) => subject !== '')).toBe(true);
    },
  },
  'from-escaping': {
    count: 1,
    check: ({ parsed }) => {
      const bodyLines = lines(elementAt(parsed, 0).bodyText);
      for (const line of [
        'From here',
        '>From there',
        '> From quoted',
        '>Fromage',
      ]) {
        expect(bodyLines).toContain(line);
      }
    },
  },
  'from-unescaped-body-lines': {
    count: 2,
    check: ({ parsed }) => {
      const bodyLines = lines(elementAt(parsed, 0).bodyText);
      for (const line of NON_SEPARATOR_FROM_LINES) {
        expect(bodyLines).toContain(line.trim());
      }
    },
  },
  multipart: {
    count: 5,
    check: ({ parsed }) => {
      expect(parsed.map(({ hasAttachment }) => hasAttachment)).toEqual([
        true,
        false,
        false,
        false,
        false,
      ]);
    },
  },
  charsets: { count: 20 },
  'rfc2047-headers': { count: 7 },
  'raw-8bit-headers': {
    count: 4,
    check: ({ parsed }) => {
      expect(elementAt(parsed, 0).subject).toBe('Grüße € “Zitat”');
    },
  },
  'mozilla-status': {
    count: 8,
    check: ({ raw }) => {
      expect(raw.map(({ flags }) => flags)).toEqual([
        UNKNOWN_FLAGS,
        known(),
        known({ read: true }),
        known({ read: true, answered: true }),
        known({ read: true, flagged: true }),
        known({ read: true, deleted: true }),
        known({ read: true, forwarded: true }),
        UNKNOWN_FLAGS,
      ]);
    },
  },
  duplicates: {
    count: 3,
    check: ({ raw, hashes }) => {
      expect(defined(hashes[0], 'the first hash')).toBe(
        defined(hashes[1], 'the second hash'),
      );
      expect(hashes[2]).not.toBe(hashes[0]);
      expect(elementAt(raw, 0).offset).not.toBe(elementAt(raw, 1).offset);
    },
  },
  'missing-message-id': {
    count: 1,
    check: ({ parsed }) => {
      expect(elementAt(parsed, 0).messageId).toBeUndefined();
    },
  },
  'nul-in-body': { count: 1 },
  'eof-without-newline': { count: 2 },
  'truncated-attachment': { count: 2 },
  'truncated-headers': { count: 2 },
  'broken-mime': { count: 5 },
  'large-message': {
    count: 1,
    check: ({ parsed }) => {
      expect(elementAt(parsed, 0).attachments.map(({ size }) => size)).toEqual([
        5_242_880,
      ]);
    },
  },
  'empty/Inbox': { count: 0 },
};

describe('mbox catalog regression', () => {
  it('has an expectation for every case and no other', () => {
    expect(catalog.map(([name]) => name).sort()).toEqual(
      Object.keys(expectations).sort(),
    );
  });

  it.each(catalog)('reads, parses and hashes %s', async (name, bytes) => {
    const result = await run(bytes);
    const { count, check } = defined(
      expectations[name],
      `an expectation for ${name}`,
    );

    expect(result.raw).toHaveLength(count);
    expect(result.anomalies).toEqual([]);
    expect(result.hashes.every((hash) => /^[0-9a-f]{64}$/.test(hash))).toBe(
      true,
    );
    check?.(result);
  });
});
