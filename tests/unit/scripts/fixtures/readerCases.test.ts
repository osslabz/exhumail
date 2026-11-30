import { describe, expect, it } from 'vitest';
import { parseMessage } from '../../../../src/core/parse/parseMessage';
import type { RawMessage } from '../../../../src/core/readers/types';
import {
  PIXEL_PNG_BASE64,
  REMOTE_ORIGIN,
} from '../../../../scripts/fixtures/remoteContent';
import {
  BULK_COUNT,
  READER_CASES,
  READER_SUBJECTS,
  REPORT_PDF_BASE64,
} from '../../../../scripts/fixtures/readerCases';
import { FIXTURE_SETS } from '../../../../scripts/fixtures/archiveTrees';
import { readAll } from '../../helpers/readAll';

const INBOX = 'Mail/Local Folders/Inbox';
const ARCHIV = 'Mail/Local Folders/Inbox.sbd/Archiv';
const BULK = 'Mail/Local Folders/Bulk';

function bytesOf(path: string): Uint8Array {
  const bytes = READER_CASES.get(path);
  if (!bytes) throw new Error(`${path} is not a reader case`);
  return bytes;
}

async function messagesOf(path: string): Promise<RawMessage[]> {
  return (await readAll(bytesOf(path))).messages;
}

function messageAt(messages: RawMessage[], index: number): RawMessage {
  const message = messages[index];
  if (!message) throw new Error(`no message at ${index}`);
  return message;
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe('reader cases', () => {
  it('is registered as a fixture set', () => {
    expect(FIXTURE_SETS['reader-cases']).toBe(READER_CASES);
  });

  it('reads 4, 2 and 1200 messages', async () => {
    expect(BULK_COUNT).toBe(1200);
    expect((await messagesOf(INBOX)).length).toBe(4);
    expect((await messagesOf(ARCHIV)).length).toBe(2);
    expect((await messagesOf(BULK)).length).toBe(1200);
  });

  it('lists the messages in file order', async () => {
    const inbox = await Promise.all(
      (await messagesOf(INBOX)).map((m) => parseMessage(m.bytes)),
    );
    expect(inbox.map((m) => m.subject)).toEqual([
      READER_SUBJECTS.html,
      READER_SUBJECTS.text,
      READER_SUBJECTS.deleted,
      READER_SUBJECTS.shared,
    ]);
    const archiv = await Promise.all(
      (await messagesOf(ARCHIV)).map((m) => parseMessage(m.bytes)),
    );
    expect(archiv.map((m) => m.subject)).toEqual([
      READER_SUBJECTS.shared,
      READER_SUBJECTS.archived,
    ]);
  });

  it('numbers the bulk messages one minute apart', async () => {
    const bulk = await messagesOf(BULK);
    const first = await parseMessage(messageAt(bulk, 0).bytes);
    const last = await parseMessage(messageAt(bulk, 1199).bytes);
    expect(first.subject).toBe('Bulk message 0001');
    expect(first.date).toBe(Date.UTC(2019, 0, 1) / 1000);
    expect(first.messageId).toBe('<bulk-0001@example.com>');
    expect(last.subject).toBe('Bulk message 1200');
    expect(last.date).toBe((Date.UTC(2019, 0, 1) + 1199 * 60_000) / 1000);
  });

  it('parses the HTML showcase parts', async () => {
    const parsed = await parseMessage(
      messageAt(await messagesOf(INBOX), 0).bytes,
    );
    expect(parsed.attachments).toEqual([
      {
        filename: null,
        mimeType: 'image/png',
        size: Buffer.from(PIXEL_PNG_BASE64, 'base64').length,
        contentId: '<pixel@example.com>',
        related: true,
      },
      {
        filename: 'report.pdf',
        mimeType: 'application/pdf',
        size: 9,
        related: false,
      },
    ]);
    expect(REPORT_PDF_BASE64).toBe('JVBERi0xLjQK');
    expect(parsed.hasAttachment).toBe(true);
  });

  it('puts the remote origin into the HTML', () => {
    expect(decode(bytesOf(INBOX))).toContain(`${REMOTE_ORIGIN}/pixel.png`);
  });

  it('stores the shared message byte for byte twice', async () => {
    const inbox = await messagesOf(INBOX);
    const archiv = await messagesOf(ARCHIV);
    expect(messageAt(inbox, 3).bytes).toEqual(messageAt(archiv, 0).bytes);
  });

  it('keeps the escaped From line in the file', () => {
    expect(decode(bytesOf(INBOX))).toContain('\n>From the archive\n');
  });

  it('carries the read and flag states the list tests use', async () => {
    const inbox = await messagesOf(INBOX);
    const archiv = await messagesOf(ARCHIV);
    expect(messageAt(inbox, 1).flags).toMatchObject({
      known: true,
      read: false,
      flagged: false,
      deleted: false,
    });
    expect(messageAt(inbox, 2).flags).toMatchObject({
      known: true,
      deleted: true,
    });
    expect(messageAt(archiv, 1).flags).toMatchObject({
      known: true,
      read: true,
      flagged: true,
    });
    expect(messageAt(inbox, 0).flags.known).toBe(false);
    expect(messageAt(inbox, 3).flags.known).toBe(false);
  });

  it('embeds a valid 1x1 PNG', () => {
    const png = Buffer.from(PIXEL_PNG_BASE64, 'base64');
    expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(png.readUInt32BE(16)).toBe(1);
    expect(png.readUInt32BE(20)).toBe(1);
  });

  it('uses only example.com addresses', () => {
    for (const bytes of READER_CASES.values()) {
      const addresses = decode(bytes).match(/[\w.+-]+@[\w.-]+/g) ?? [];
      for (const address of addresses) {
        expect(address).toMatch(/@example\.com$/);
      }
    }
  });
});
