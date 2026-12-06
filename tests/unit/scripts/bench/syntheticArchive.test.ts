import { describe, expect, it } from 'vitest';
import {
  syntheticMailboxes,
  type SyntheticMailbox,
} from '../../../../scripts/bench/syntheticArchive';
import { SEPARATORS } from '../../../../scripts/fixtures/mboxCases';
import { elementAt } from '../../../../src/core/indexedAccess';
import { parseMessage } from '../../../../src/core/parse/parseMessage';
import { mboxReader } from '../../../../src/core/readers/mbox/mboxReader';
import { collect } from '../../helpers/collect';
import { toBlob } from '../../helpers/readAll';

const decoder = new TextDecoder();

function generate(messages: number, seed = 1): SyntheticMailbox[] {
  return [...syntheticMailboxes({ messages, seed })];
}

async function readRaw(mailbox: SyntheticMailbox) {
  return collect(mboxReader.read(toBlob(mailbox.bytes)));
}

async function readTexts(mailboxes: readonly SyntheticMailbox[]) {
  const texts: string[] = [];
  for (const mailbox of mailboxes) {
    const raw = await readRaw(mailbox);
    texts.push(...raw.map((message) => decoder.decode(message.bytes)));
  }
  return texts;
}

describe('syntheticMailboxes', () => {
  it('is deterministic for a seed', () => {
    const first = generate(200);
    expect(generate(200).map(({ bytes }) => bytes)).toEqual(
      first.map(({ bytes }) => bytes),
    );
    expect(generate(200, 2).map(({ bytes }) => bytes)).not.toEqual(
      first.map(({ bytes }) => bytes),
    );
  });

  it('writes the requested message count', async () => {
    const mailboxes = generate(200);
    expect(mailboxes).toHaveLength(20);
    expect(mailboxes[0]).toMatchObject({
      path: 'Mail/Local Folders/Inbox.sbd/Box-01',
      folderPath: 'Mail/Local Folders/Inbox/Box-01',
      messages: 10,
    });
    const last = elementAt(mailboxes, 19);
    expect(last.path).toBe('Mail/Local Folders/Inbox.sbd/Box-20');
    expect(last.folderPath).toBe('Mail/Local Folders/Inbox/Box-20');
    const counts = await Promise.all(
      mailboxes.map(async (mailbox) => (await readRaw(mailbox)).length),
    );
    expect(counts).toEqual(mailboxes.map(({ messages }) => messages));
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(200);
  });

  it('spreads a remainder over the first boxes', () => {
    const counts = generate(207).map(({ messages }) => messages);
    expect(counts.slice(0, 7)).toEqual(Array(7).fill(11));
    expect(counts.slice(7)).toEqual(Array(13).fill(10));
  });

  it('rejects fewer messages than mailboxes', () => {
    expect(() => generate(19)).toThrow(RangeError);
  });

  it('alternates line endings and uses the dash separator', () => {
    const heads = generate(200).map(({ bytes }) =>
      decoder.decode(bytes.subarray(0, 100)),
    );
    const first = elementAt(heads, 0);
    const second = elementAt(heads, 1);
    expect(first.startsWith(`${SEPARATORS.dash}\r\n`)).toBe(true);
    expect(second.startsWith(`${SEPARATORS.dash}\n`)).toBe(true);
    expect(second.startsWith(`${SEPARATORS.dash}\r\n`)).toBe(false);
  });

  // The tolerances need 2,000 messages, about 1.6 s alone; the margin covers a loaded machine.
  it('mixes the specified features', async () => {
    const texts = await readTexts(generate(2000));
    const percent = (predicate: (text: string) => boolean) =>
      (100 * texts.filter(predicate).length) / texts.length;
    const status = (value: string) =>
      percent((text) => text.includes(`X-Mozilla-Status: ${value}`));

    expect(
      Math.abs(percent((text) => text.includes('multipart/mixed')) - 10),
    ).toBeLessThan(3);
    expect(
      Math.abs(percent((text) => /^Content-Type: text\/html/im.test(text)) - 5),
    ).toBeLessThan(2);
    expect(Math.abs(status('0001') - 70)).toBeLessThan(4);
    expect(Math.abs(status('0000') - 20)).toBeLessThan(4);
    expect(Math.abs(status('0005') - 5)).toBeLessThan(4);
    expect(Math.abs(status('0009') - 5)).toBeLessThan(4);

    const ids = texts.map((text) => /^Message-ID: (.+)$/im.exec(text)?.[1]);
    expect(ids).not.toContain(undefined);
    const duplicates = (100 * (ids.length - new Set(ids).size)) / ids.length;
    expect(Math.abs(duplicates - 2)).toBeLessThan(1.5);
  }, 30_000);

  it('sizes attachments from 10 to 200 KB and names them <word>-<n>.pdf', async () => {
    const withAttachment = (await readTexts(generate(400))).filter((text) =>
      text.includes('multipart/mixed'),
    );
    expect(withAttachment.length).toBeGreaterThan(0);
    for (const text of withAttachment) {
      expect(text).toMatch(/filename="\p{L}+-\d+\.pdf"/u);
      const encoded = elementAt(
        text
          .slice(text.indexOf('Content-Transfer-Encoding: base64'))
          .split(/\r?\n\r?\n/),
        1,
      ).replaceAll(/\s/g, '');
      const decodedSize = Buffer.from(encoded, 'base64').length;
      expect(decodedSize).toBeGreaterThanOrEqual(10_000);
      expect(decodedSize).toBeLessThanOrEqual(200_000);
    }
  });

  it('uses only example.com addresses', async () => {
    const texts = await readTexts(generate(200));
    const addresses = texts.flatMap(
      (text) => text.match(/[^\s<>,"]+@[^\s<>,"]+/g) ?? [],
    );
    expect(addresses.length).toBeGreaterThan(200);
    for (const address of addresses) {
      expect(address).toMatch(/@example\.com$/);
    }
  });

  it('produces messages the parser reads back', async () => {
    const raw = await readRaw(elementAt(generate(200), 0));
    const parsed = await Promise.all(
      raw.map((message) => parseMessage(message.bytes)),
    );
    for (const message of parsed) {
      expect(message.subject.split(' ').length).toBeGreaterThanOrEqual(3);
      expect(message.from?.email).toMatch(/^[a-z.]+@example\.com$/);
      expect(message.date).toBeGreaterThanOrEqual(Date.UTC(2005, 0, 1) / 1000);
      expect(message.date).toBeLessThanOrEqual(
        Date.UTC(2024, 11, 31, 23, 59, 59) / 1000,
      );
    }
  });
});
