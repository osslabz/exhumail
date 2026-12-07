import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { latin1, MBOX_CASES } from '../../../scripts/fixtures/mboxCases';
import {
  CORRUPT_BASES,
  patchU16,
  TBB_BASES,
  tbbBase,
  type TbbRecordSpec,
} from '../../../scripts/fixtures/tbb';
import {
  countFolders,
  countMessages,
  readArchive,
  readMboxMessages,
  type OracleMailbox,
} from '../../../tests/acceptance/oracle';

const FIXTURES = new URL('../../../fixtures/', import.meta.url).pathname;

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'exhumail-oracle-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function write(path: string, content: string | Uint8Array): string {
  const file = join(dir, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

function mboxCase(name: string): string {
  const bytes = MBOX_CASES.get(name);
  if (!bytes) throw new Error(`No mbox case ${name}`);
  return write(name, bytes);
}

const leaf = (path: string) => path.split('/').pop();

const counted = ({ path, messages }: OracleMailbox) => [
  leaf(path),
  messages?.length ?? null,
];

const SEPARATOR = 'From - Mon Aug 14 11:23:45 2017';

function message(subject: string, headers: string[] = []): string {
  return [
    'From: alice@example.org',
    `Subject: ${subject}`,
    ...headers,
    '',
    'body',
    '',
  ].join('\n');
}

const mbox = (...messages: string[]) =>
  messages.map((text) => `${SEPARATOR}\n${text}\n`).join('');

const LIVE = ['X-Mozilla-Status: 0001'];
const DELETED = ['X-Mozilla-Status: 0009'];
const TBB_DELETED = 1;

const record = (text: string, flags = 0): TbbRecordSpec => ({
  message: latin1(text),
  flags,
});

const tbb = (...records: TbbRecordSpec[]) => tbbBase(records).bytes;

async function folderCounts(includeDeleted: boolean) {
  return countFolders(await readArchive(dir), { includeDeleted });
}

describe('readArchive', () => {
  it('counts the Thunderbird-like fixture', async () => {
    const mailboxes = await readArchive(`${FIXTURES}thunderbird-profile`);

    expect(mailboxes.map(({ format }) => format)).toEqual(
      Array(6).fill('mbox'),
    );
    expect(mailboxes.map(counted)).toEqual([
      ['INBOX', 3],
      ['INBOX.v20160713-49736ce7', 1],
      ['Inbox', 2],
      ['Archiv', 1],
      ['web.de', 2],
      ['Unsent Messages', 0],
    ]);
  });

  it('names each Thunderbird folder by its file, without .sbd', async () => {
    const mailboxes = await readArchive(`${FIXTURES}thunderbird-profile`);

    expect(mailboxes.map(({ folderPath }) => folderPath)).toEqual([
      'ImapMail/imap.example.org/INBOX',
      'ImapMail/imap.example.org/INBOX.v20160713-49736ce7',
      'Mail/Local Folders/Inbox',
      'Mail/Local Folders/Inbox/Archiv',
      'Mail/Local Folders/Inbox/web.de',
      'Mail/Local Folders/Unsent Messages',
    ]);
  });

  it('reads the The Bat!-like fixture record by record', async () => {
    const mailboxes = await readArchive(`${FIXTURES}thebat-mail`);

    expect(mailboxes.map(({ format }) => format)).toEqual(Array(3).fill('tbb'));
    expect(mailboxes.map(counted)).toEqual([
      ['0C19C81E.TBB', 1],
      ['MESSAGES.v20180429-1a2b3c4d.tbb', 1],
      ['MESSAGES.tbb', 2],
    ]);
    expect(mailboxes.map(({ folderPath }) => folderPath)).toEqual([
      'catch@example.org/Inbox',
      'info@example.org/Inbox/Kunden',
      'info@example.org/Inbox',
    ]);
  });

  it('reads the status of every record of a sound base', async () => {
    write('valid/MESSAGES.tbb', TBB_BASES.valid().bytes);
    write('header-0x40/MESSAGES.tbb', TBB_BASES['record-header-0x40']().bytes);
    write('magic/MESSAGES.tbb', TBB_BASES['magic-in-message']().bytes);
    write('empty/MESSAGES.tbb', TBB_BASES.empty().bytes);

    const mailboxes = await readArchive(dir);

    expect(
      mailboxes.map(({ folderPath, messages }) => [
        folderPath,
        messages?.map(({ deleted }) => deleted),
      ]),
    ).toEqual([
      ['empty', []],
      ['header-0x40', [false, false, false]],
      ['magic', [false, false, false]],
      ['valid', [false, false, false, false, false, false, true, false]],
    ]);
  });

  it('takes a The Bat! base only with all six magic bytes', async () => {
    const sound = TBB_BASES.empty().bytes;
    write('six/MESSAGES.tbb', sound);
    write('four/MESSAGES.tbb', patchU16(sound, 4, 0x0c00));

    expect(
      (await readArchive(dir)).map(({ path, messages }) => [path, messages]),
    ).toEqual([['six/MESSAGES.tbb', []]]);
  });

  it('gives no messages for a base whose records it cannot follow', async () => {
    const followed = CORRUPT_BASES.filter(
      (name) => name !== 'bad-file-header-length',
    );
    for (const name of followed) {
      write(`${name}/MESSAGES.tbb`, TBB_BASES[name]().bytes);
    }

    const mailboxes = await readArchive(dir);

    expect(mailboxes.map(({ folderPath }) => folderPath)).toEqual(
      [...followed].sort(),
    );
    expect(mailboxes.map(({ messages }) => messages)).toEqual(
      followed.map(() => null),
    );
  });

  it('ignores the noise fixture', async () => {
    expect(await readArchive(`${FIXTURES}no-archive`)).toEqual([]);
  });

  it('finds mailboxes by content whatever the extension', async () => {
    write('x.sqlite', 'From - Mon Aug 14 11:23:45 2017\nbody\n');
    write('logins.json', 'From - Mon Aug 14 11:23:45 2017\nbody\n');

    expect((await readArchive(dir)).map(counted)).toEqual([
      ['logins.json', 1],
      ['x.sqlite', 1],
    ]);
  });

  it('skips profile directories only beside prefs.js', async () => {
    write('prefs.js', 'user_pref("a", 1);\n');
    write('cache2/entries/mail', 'From - Mon Aug 14 11:23:45 2017\nbody\n');
    write('bat/storage/box', 'From - Mon Aug 14 11:23:45 2017\nbody\n');

    expect((await readArchive(dir)).map(({ path }) => path)).toEqual([
      'bat/storage/box',
    ]);
  });

  it('reports paths relative to the root, sorted', async () => {
    write('b/box', 'From \nA: 1\n');
    write('a/box', 'From \nA: 1\n');

    expect((await readArchive(dir)).map(({ path }) => path)).toEqual([
      'a/box',
      'b/box',
    ]);
  });

  it('ignores a file whose bare From line is followed by a body line', async () => {
    write('a/box', 'From \nhello\n');

    expect(await readArchive(dir)).toEqual([]);
  });

  it('does not count a file whose first line never ends', async () => {
    write('a/box', 'From : Mon Aug 14 11:23:45 2017');

    expect(await readArchive(dir)).toEqual([]);
  });

  it('treats an empty file with a summary sibling as an empty mbox', async () => {
    write('Sent', '');
    write('Sent.msf', 'summary');
    write('Lonely', '');

    expect(await readArchive(dir)).toEqual([
      { path: 'Sent', format: 'mbox', folderPath: 'Sent', messages: [] },
    ]);
  });
});

describe('readMboxMessages', () => {
  const count = async (file: string) => (await readMboxMessages(file)).length;

  it('reads the deleted flag from the X-Mozilla-Status header', async () => {
    const file = write(
      'box',
      mbox(
        message('a'),
        message('b', LIVE),
        message('c', DELETED),
        message('d', ['X-Mozilla-Status: 0008x']),
        message('e').replace('body', DELETED.join('')),
      ),
    );

    expect(
      (await readMboxMessages(file)).map(({ deleted }) => deleted),
    ).toEqual([false, false, true, false, false]);
  });

  it.each(['\r\n', '\r\r\n'])(
    'reads the deleted flag from a header ending in %j',
    async (lineEnd) => {
      const file = write(
        'box',
        mbox(message('a', LIVE), message('b', DELETED)).replaceAll(
          '\n',
          lineEnd,
        ),
      );

      expect(
        (await readMboxMessages(file)).map(({ deleted }) => deleted),
      ).toEqual([false, true]);
    },
  );

  it('counts mixed separator dialects and CRLF', async () => {
    expect(await count(mboxCase('separator-mixed'))).toBe(4);
    expect(await count(mboxCase('separator-token'))).toBe(3);
    expect(await count(mboxCase('from-unescaped-body-lines'))).toBe(2);
  });

  it('counts a separator without seconds', async () => {
    const file = write(
      'box',
      'From a@example.com Mon Jan  5 10:30\nSubject: x\n\nbody\n',
    );

    expect(await count(file)).toBe(1);
  });

  it('does not count a From line that is no separator', async () => {
    const file = write(
      'box',
      'From \nSubject: x\n\nFrom me to you\nFrom a@example.com Mon Jan 5\n',
    );

    expect(await count(file)).toBe(1);
  });

  it('does not count a bare From line before a body line', async () => {
    const file = write(
      'box',
      'From \nA: 1\n\nbody\nFrom \nnot a header\nFrom \nB: 2\n',
    );

    expect(await count(file)).toBe(2);
  });

  it('counts an empty message at a bare From line before a dated separator that is also header-shaped', async () => {
    const file = write('box', 'From \nFrom : Mon Aug 14 11:23:45 2017\nA: 1\n');

    expect(await count(file)).toBe(2);
  });

  it('finds separators split across chunks', async () => {
    const files = ['separator-mixed', 'separator-token'].map(mboxCase);
    for (const file of files) {
      const expected = await readMboxMessages(file);
      for (const chunkSize of [1, 3, 7]) {
        expect(await readMboxMessages(file, { chunkSize })).toEqual(expected);
      }
    }
  });
});

describe('countFolders', () => {
  beforeEach(() => {
    write(
      'Local Folders/Inbox',
      mbox(
        message('a'),
        message('a', LIVE).replaceAll('\n', '\r\n'),
        message('b', DELETED),
      ),
    );
    write(
      'Local Folders/Inbox.sbd/Archiv',
      mbox(message('b'), message('c', DELETED)),
    );
    write(
      'Bat/Inbox/MESSAGES.tbb',
      tbb(record(message('a')), record(message('d'))),
    );
    write(
      'Bat/Inbox/MESSAGES.v20180429-1a2b3c4d.tbb',
      tbb(record(message('d')), record(message('e'), TBB_DELETED)),
    );
  });

  it('counts the distinct live messages of each folder', async () => {
    expect(await folderCounts(false)).toEqual([
      { folderPath: 'Bat/Inbox', messages: 2 },
      { folderPath: 'Local Folders/Inbox', messages: 1 },
      { folderPath: 'Local Folders/Inbox/Archiv', messages: 1 },
    ]);
  });

  it('adds a deleted message where no copy of it is live', async () => {
    expect(await folderCounts(true)).toEqual([
      { folderPath: 'Bat/Inbox', messages: 3 },
      { folderPath: 'Local Folders/Inbox', messages: 1 },
      { folderPath: 'Local Folders/Inbox/Archiv', messages: 2 },
    ]);
  });

  it('has no count for a folder holding a base it cannot follow', async () => {
    write('Bat/Inbox/MESSAGES.old.tbb', TBB_BASES['bad-record-magic']().bytes);

    expect(await folderCounts(false)).toEqual([
      { folderPath: 'Bat/Inbox', messages: null },
      { folderPath: 'Local Folders/Inbox', messages: 1 },
      { folderPath: 'Local Folders/Inbox/Archiv', messages: 1 },
    ]);
  });

  it('has no count with deleted messages where an unread base may hold a live copy', async () => {
    write('Damaged/MESSAGES.tbb', TBB_BASES['bad-record-magic']().bytes);

    expect(await folderCounts(true)).toEqual([
      { folderPath: 'Bat/Inbox', messages: null },
      { folderPath: 'Damaged', messages: null },
      { folderPath: 'Local Folders/Inbox', messages: 1 },
      { folderPath: 'Local Folders/Inbox/Archiv', messages: null },
    ]);
  });
});

describe('countMessages', () => {
  beforeEach(() => {
    write('Inbox', mbox(message('a'), message('b', DELETED)));
    write(
      'Bat/Inbox/MESSAGES.tbb',
      tbb(record(message('a'), TBB_DELETED), record(message('c'), TBB_DELETED)),
    );
  });

  it('counts the distinct live messages, and all of them with deleted ones', async () => {
    expect(countMessages(await readArchive(dir))).toEqual({
      live: 1,
      withDeleted: 3,
    });
  });

  it('has no totals where a base it cannot follow may hold messages', async () => {
    write('Damaged/MESSAGES.tbb', TBB_BASES['bad-record-magic']().bytes);

    expect(countMessages(await readArchive(dir))).toBeNull();
  });
});

describe('message identity', () => {
  async function countsOf(files: Record<string, string | Uint8Array>) {
    for (const [path, content] of Object.entries(files)) write(path, content);
    return (await folderCounts(true)).map(({ messages }) => messages);
  }

  it('ignores bookkeeping headers, line ends and trailing white space', async () => {
    const bookkeeping = [
      'Status: RO',
      'X-Status: A',
      'X-Keywords: $label1',
      '  continued',
      'X-UID: 7',
      'X-UIDL : 0815',
      'x-account-key: account1',
      'X-Mozilla-Keys: ',
    ];
    const noisy = message('a', bookkeeping)
      .split('\n')
      .map((line) => (line === '' ? line : `${line} \t`))
      .join('\r\n');

    expect(
      await countsOf({ box: mbox(message('a'), `${noisy}\r\n\r\n`) }),
    ).toEqual([1]);
  });

  it('keeps every other header and body line', async () => {
    expect(
      await countsOf({
        box: mbox(
          message('a'),
          message('a', ['X-Other: 1']),
          message('a').replace('body', 'body '),
          message('a').replace('body', ' body'),
        ),
      }),
    ).toEqual([3]);
  });

  it('undoes mboxrd escaping in mbox only', async () => {
    const escaped = message('a').replace('body', '>From here\n>>From there');
    const unescaped = message('a').replace('body', 'From here\n>From there');

    expect(
      await countsOf({
        box: mbox(escaped),
        'Bat/MESSAGES.tbb': tbb(record(unescaped, TBB_DELETED)),
        'Bat2/MESSAGES.tbb': tbb(record(escaped, TBB_DELETED)),
      }),
    ).toEqual([0, 1, 1]);
  });
});
