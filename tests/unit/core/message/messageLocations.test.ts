import type { Database } from '@sqlite.org/sqlite-wasm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { indexArchive } from '../../../../src/core/index/indexer';
import { LOCATION_FLAG } from '../../../../src/core/index/locationFlags';
import { readMessageLocations } from '../../../../src/core/message/messageLocations';
import {
  corpusMessage,
  mbox,
  memoryMailboxFile,
  testDeps,
} from '../../helpers/corpusMessage';
import { buildExpungedCopyIndex } from '../../helpers/expungedCopyIndex';
import { openTestDatabase } from '../../helpers/indexTestDb';
import { buildQueryCorpus } from '../../helpers/queryCorpus';

describe('readMessageLocations', () => {
  describe('on the query corpus', () => {
    let db: Database;

    beforeAll(async () => {
      db = await buildQueryCorpus();
    });

    afterAll(() => {
      db.close();
    });

    const idOf = (subject: string) =>
      db.selectValue(`SELECT id FROM message WHERE subject = ?`, [
        subject,
      ]) as number;

    it('returns the hash and every location', () => {
      const id = idOf('Quarterly report');

      const found = readMessageLocations(db, id);

      expect(found?.contentHash).toBe(
        db.selectValue(`SELECT content_hash FROM message WHERE id = ?`, [id]),
      );
      const stored = db.selectObjects(
        `SELECT id, byte_offset, byte_len, flags FROM message_location WHERE message_id = ? ORDER BY id`,
        [id],
      );
      expect(found?.locations).toEqual([
        {
          id: stored[0]?.id,
          path: 'Mail/Local Folders/Inbox',
          format: 'mbox',
          folderPath: 'Mail/Local Folders/Inbox',
          offset: stored[0]?.byte_offset,
          length: stored[0]?.byte_len,
          flags: stored[0]?.flags,
          listed: true,
        },
        {
          id: stored[1]?.id,
          path: 'Mail/Local Folders/Inbox.sbd/Archiv',
          format: 'mbox',
          folderPath: 'Mail/Local Folders/Inbox/Archiv',
          offset: stored[1]?.byte_offset,
          length: stored[1]?.byte_len,
          flags: LOCATION_FLAG.known | LOCATION_FLAG.read,
          listed: true,
        },
      ]);
    });

    it('returns the indexed date', () => {
      expect(readMessageLocations(db, idOf('Stromrechnung März'))?.date).toBe(
        1552636800,
      );
      expect(readMessageLocations(db, idOf('Undated note'))?.date).toBeNull();
    });

    it('returns undefined for an unknown id', () => {
      expect(readMessageLocations(db, 987654)).toBeUndefined();
    });
  });

  describe('on expunged copies', () => {
    let db: Database;

    beforeAll(async () => {
      db = await buildExpungedCopyIndex();
    });

    afterAll(() => {
      db.close();
    });

    function listedByFolder(subject: string): Record<string, boolean> {
      const id = db.selectValue(`SELECT id FROM message WHERE subject = ?`, [
        subject,
      ]) as number;
      const locations = readMessageLocations(db, id)?.locations ?? [];
      return Object.fromEntries(
        locations.map(({ folderPath, listed }) => [folderPath, listed]),
      );
    }

    it('marks the copies whose folder lists the message', () => {
      // "Moved": live in Inbox, expunged in Old
      expect(listedByFolder('Moved')).toEqual({ Inbox: true, Old: false });
      // "Gone": every copy expunged, so each folder lists it when deleted messages show
      expect(listedByFolder('Gone')).toEqual({ Old: true, Trash: true });
    });
  });

  it('lists copies without the deleted bit first', async () => {
    const db = await openTestDatabase();
    const message = (status: string) =>
      corpusMessage({
        from: 'a@example.com',
        to: ['b@example.com'],
        subject: 'twice',
        body: 'same body',
        messageId: '<twice@example.com>',
        status,
      });
    await indexArchive(
      [
        memoryMailboxFile('A', mbox(message('0009'))),
        memoryMailboxFile('B', mbox(message('0001'))),
      ],
      testDeps(db),
    );
    const id = db.selectValue(`SELECT id FROM message`) as number;

    const found = readMessageLocations(db, id);

    expect(found?.locations.map(({ path }) => path)).toEqual(['B', 'A']);
    db.close();
  });

  it('gives two copies in one mailbox different ids', async () => {
    const db = await openTestDatabase();
    const message = corpusMessage({
      from: 'a@example.com',
      to: ['b@example.com'],
      subject: 'twice',
      body: 'same body',
      messageId: '<twice@example.com>',
    });
    await indexArchive(
      [memoryMailboxFile('A', mbox(message, message))],
      testDeps(db),
    );
    const id = db.selectValue(`SELECT id FROM message`) as number;

    const ids = readMessageLocations(db, id)?.locations.map((l) => l.id);

    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    db.close();
  });
});
