import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  sniffMailboxFormat,
  SNIFF_BYTES,
} from '../../../../src/core/archive/sniff';
import { FIXTURE_SETS } from '../../../../scripts/fixtures/archiveTrees';

const FIXTURES_DIR = new URL('../../../../fixtures/', import.meta.url);

function sniffed(
  set: string,
  path: string,
): ReturnType<typeof sniffMailboxFormat> {
  const bytes = FIXTURE_SETS[set]?.get(path);
  if (!bytes) throw new Error(`${set}/${path} is not in the fixture set`);
  return sniffMailboxFormat(bytes.subarray(0, SNIFF_BYTES));
}

describe('fixture sets', () => {
  it('registers every set directory under fixtures/', () => {
    const directories = readdirSync(FIXTURES_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    expect(Object.keys(FIXTURE_SETS).sort()).toEqual(directories.sort());
  });

  it.each([
    'Mail/Local Folders/Inbox',
    'Mail/Local Folders/Inbox.sbd/web.de',
    'Mail/Local Folders/Inbox.sbd/Archiv',
    'ImapMail/imap.example.org/INBOX',
    'ImapMail/imap.example.org/INBOX.v20160713-49736ce7',
    'cache2/entries/4F1A2B3C',
  ])('thunderbird-profile/%s is sniffed as mbox', (path) => {
    expect(sniffed('thunderbird-profile', path)).toBe('mbox');
  });

  it.each([
    'Mail/Local Folders/Unsent Messages',
    'Mail/Local Folders/Trash',
    'Mail/Local Folders/Inbox.msf',
    'prefs.js',
    'logins.json',
    'places.sqlite',
  ])('thunderbird-profile/%s is not sniffed as a mailbox', (path) => {
    expect(sniffed('thunderbird-profile', path)).toBeNull();
  });

  it('thunderbird-profile/Notes starts with a line that is not a separator', () => {
    expect(
      sniffed('thunderbird-profile', 'Mail/Local Folders/Notes'),
    ).toBeNull();
  });

  it.each([
    'info@example.org/Inbox/MESSAGES.tbb',
    'info@example.org/Inbox/Kunden/MESSAGES.v20180429-1a2b3c4d.tbb',
    'catch@example.org/Inbox/0C19C81E.TBB',
  ])('thebat-mail/%s is sniffed as tbb', (path) => {
    expect(sniffed('thebat-mail', path)).toBe('tbb');
  });

  it.each([
    'info@example.org/Inbox/Kunden/MESSAGES.v20180429-5e6f7a8b.tbi',
    'info@example.org/Inbox/Kunden/Alt/MESSAGES.v20180429-0badf00d.tbi',
  ])('thebat-mail/%s is an index, not a mailbox', (path) => {
    expect(sniffed('thebat-mail', path)).toBeNull();
  });

  it.each(['readme.txt', 'data.json', 'notes', 'photo.jpg', 'empty'])(
    'no-archive/%s is not sniffed as a mailbox',
    (path) => {
      expect(sniffed('no-archive', path)).toBeNull();
    },
  );
});
