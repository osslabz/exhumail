import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MBOX_CASES } from '../../../scripts/fixtures/mboxCases';
import {
  countArchive,
  countMboxMessages,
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

describe('countArchive', () => {
  it('counts the Thunderbird-like fixture', async () => {
    const mailboxes = await countArchive(`${FIXTURES}thunderbird-profile`);

    expect(mailboxes.map(({ format }) => format)).toEqual(
      Array(6).fill('mbox'),
    );
    expect(
      mailboxes.map(({ path, messages }) => [leaf(path), messages]),
    ).toEqual([
      ['INBOX', 3],
      ['INBOX.v20160713-49736ce7', 1],
      ['Inbox', 2],
      ['Archiv', 1],
      ['web.de', 2],
      ['Unsent Messages', 0],
    ]);
  });

  it('counts the The Bat!-like fixture', async () => {
    const mailboxes = await countArchive(`${FIXTURES}thebat-mail`);

    expect(mailboxes.map(({ format }) => format)).toEqual(Array(3).fill('tbb'));
    expect(
      mailboxes.map(({ path, messages }) => [leaf(path), messages]),
    ).toEqual([
      ['0C19C81E.TBB', null],
      ['MESSAGES.v20180429-1a2b3c4d.tbb', 1],
      ['MESSAGES.tbb', null],
    ]);
  });

  it('ignores the noise fixture', async () => {
    expect(await countArchive(`${FIXTURES}no-archive`)).toEqual([]);
  });

  it('finds mailboxes by content whatever the extension', async () => {
    write('x.sqlite', 'From - Mon Aug 14 11:23:45 2017\nbody\n');
    write('logins.json', 'From - Mon Aug 14 11:23:45 2017\nbody\n');

    expect(await countArchive(dir)).toEqual([
      { path: 'logins.json', format: 'mbox', messages: 1 },
      { path: 'x.sqlite', format: 'mbox', messages: 1 },
    ]);
  });

  it('skips profile directories only beside prefs.js', async () => {
    write('prefs.js', 'user_pref("a", 1);\n');
    write('cache2/entries/mail', 'From - Mon Aug 14 11:23:45 2017\nbody\n');
    write('bat/storage/box', 'From - Mon Aug 14 11:23:45 2017\nbody\n');

    expect(await countArchive(dir)).toEqual([
      { path: 'bat/storage/box', format: 'mbox', messages: 1 },
    ]);
  });

  it('reports paths relative to the root, sorted', async () => {
    write('b/box', 'From \nA: 1\n');
    write('a/box', 'From \nA: 1\n');

    expect(await countArchive(dir)).toEqual([
      { path: 'a/box', format: 'mbox', messages: 1 },
      { path: 'b/box', format: 'mbox', messages: 1 },
    ]);
  });

  it('ignores a file whose bare From line is followed by a body line', async () => {
    write('a/box', 'From \nhello\n');

    expect(await countArchive(dir)).toEqual([]);
  });

  it('does not count a file whose first line never ends', async () => {
    write('a/box', 'From : Mon Aug 14 11:23:45 2017');

    expect(await countArchive(dir)).toEqual([]);
  });

  it('treats an empty file with a summary sibling as an empty mbox', async () => {
    write('Sent', '');
    write('Sent.msf', 'summary');
    write('Lonely', '');

    expect(await countArchive(dir)).toEqual([
      { path: 'Sent', format: 'mbox', messages: 0 },
    ]);
  });
});

describe('countMboxMessages', () => {
  it('counts mixed separator dialects and CRLF', async () => {
    expect(await countMboxMessages(mboxCase('separator-mixed'))).toBe(4);
    expect(await countMboxMessages(mboxCase('separator-token'))).toBe(3);
    expect(await countMboxMessages(mboxCase('from-unescaped-body-lines'))).toBe(
      2,
    );
  });

  it('counts a separator without seconds', async () => {
    const file = write(
      'box',
      'From a@example.com Mon Jan  5 10:30\nSubject: x\n\nbody\n',
    );

    expect(await countMboxMessages(file)).toBe(1);
  });

  it('does not count a From line that is no separator', async () => {
    const file = write(
      'box',
      'From \nSubject: x\n\nFrom me to you\nFrom a@example.com Mon Jan 5\n',
    );

    expect(await countMboxMessages(file)).toBe(1);
  });

  it('does not count a bare From line before a body line', async () => {
    const file = write(
      'box',
      'From \nA: 1\n\nbody\nFrom \nnot a header\nFrom \nB: 2\n',
    );

    expect(await countMboxMessages(file)).toBe(2);
  });

  it('counts an empty message at a bare From line before a dated separator that is also header-shaped', async () => {
    const file = write('box', 'From \nFrom : Mon Aug 14 11:23:45 2017\nA: 1\n');

    expect(await countMboxMessages(file)).toBe(2);
  });

  it('finds separators split across chunks', async () => {
    const files = ['separator-mixed', 'separator-token'].map(mboxCase);
    for (const file of files) {
      const expected = await countMboxMessages(file);
      for (const chunkSize of [1, 3, 7]) {
        expect(await countMboxMessages(file, { chunkSize })).toBe(expected);
      }
    }
  });
});
