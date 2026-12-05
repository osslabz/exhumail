import type { Database } from '@sqlite.org/sqlite-wasm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MessageParseError } from '../../../../src/core/errors';
import { elementAt } from '../../../../src/core/indexedAccess';
import {
  indexArchive,
  type IndexerDeps,
} from '../../../../src/core/index/indexer';
import type { IndexProgress } from '../../../../src/core/index/types';
import { contentHash } from '../../../../src/core/parse/contentHash';
import { parseMessage } from '../../../../src/core/parse/parseMessage';
import { MAILBOX_FORMATS } from '../../../../src/core/readers/mailboxFormats';
import { unescapeMboxrdFrom } from '../../../../src/core/readers/mbox/unescapeFrom';
import type {
  MailboxReader,
  RawMessage,
} from '../../../../src/core/readers/types';
import {
  SEPARATORS,
  rawMboxFile,
  utf8,
} from '../../../../scripts/fixtures/mboxCases';
import {
  corpusMessage,
  formatsWithReader,
  mbox,
  mboxWith,
  memoryMailboxFile,
  testDeps,
} from '../../helpers/corpusMessage';
import { openTestDatabase } from '../../helpers/indexTestDb';
import { readAll } from '../../helpers/readAll';
import { sha256 } from '../../helpers/sha256';

const MARCH_15_2019 = 'Fri, 15 Mar 2019 08:00:00 +0000';

function simple(subject: string, overrides: { status?: string } = {}) {
  return corpusMessage({
    from: 'sender@example.com',
    to: ['rcpt@example.com'],
    subject,
    body: `Body of ${subject}`,
    messageId: `<${subject}@example.com>`,
    ...overrides,
  });
}

describe('indexArchive', () => {
  let db: Database;

  beforeEach(async () => {
    db = await openTestDatabase();
  });

  afterEach(() => {
    db.close();
  });

  const count = (table: string) =>
    db.selectValue(`SELECT count(*) FROM ${table}`);
  const objects = (sql: string, bind: (string | number)[] = []) =>
    db.selectObjects(sql, bind);
  const matches = (table: 'fts' | 'fts_tri', query: string) =>
    db.selectValues(`SELECT rowid FROM ${table} WHERE ${table} MATCH ?`, [
      query,
    ]);

  it('indexes every message of a new mailbox', async () => {
    const source = memoryMailboxFile(
      'a.mbox',
      mbox(simple('one'), simple('two'), simple('three')),
    );

    const summary = await indexArchive([source], testDeps(db));

    expect(summary).toMatchObject({
      status: 'completed',
      messagesRead: 3,
      messagesAdded: 3,
    });
    expect(summary.mailboxes).toEqual([
      {
        path: 'a.mbox',
        outcome: 'indexed',
        messages: 3,
        duplicates: 0,
        parseErrors: 0,
        anomalies: 0,
      },
    ]);
    expect(count('message')).toBe(3);
    expect(count('message_location')).toBe(3);
    expect(
      db.selectValue(`SELECT indexed_complete FROM source WHERE path = ?`, [
        'a.mbox',
      ]),
    ).toBe(1);
  });

  it('stores the parsed metadata', async () => {
    const message = corpusMessage({
      from: 'Jürgen Müller <juergen@example.com>',
      to: ['Anna <anna@example.com>'],
      cc: ['carol@example.com'],
      subject: 'Rechnung',
      date: MARCH_15_2019,
      messageId: '<m1@example.com>',
      body: 'Bitte zahlen',
      attachment: {
        filename: 'report.pdf',
        mime: 'application/pdf',
        base64: 'JVBERi0xLjQK',
      },
    });

    await indexArchive(
      [memoryMailboxFile('a.mbox', mbox(message))],
      testDeps(db),
    );

    expect(
      objects(
        `SELECT subject, from_name, from_email, message_id, date, has_attachment, size FROM message`,
      ),
    ).toEqual([
      {
        subject: 'Rechnung',
        from_name: 'Jürgen Müller',
        from_email: 'juergen@example.com',
        message_id: '<m1@example.com>',
        date: 1552636800,
        has_attachment: 1,
        size: elementAt((await readAll(mbox(message))).messages, 0).length,
      },
    ]);
    expect(
      objects(`SELECT role, name, email FROM address ORDER BY rowid`),
    ).toEqual([
      { role: 'from', name: 'Jürgen Müller', email: 'juergen@example.com' },
      { role: 'to', name: 'Anna', email: 'anna@example.com' },
      { role: 'cc', name: '', email: 'carol@example.com' },
    ]);
    expect(objects(`SELECT filename, mime, size FROM attachment`)).toEqual([
      { filename: 'report.pdf', mime: 'application/pdf', size: 9 },
    ]);
  });

  it('stores the folded folder path and refolds it when the folder changes', async () => {
    const file = mbox(simple('a'));
    await indexArchive(
      [
        memoryMailboxFile('a.mbox', file, {
          folderPath: 'Archiv/ÜBERSICHT'.normalize('NFD'),
        }),
      ],
      testDeps(db),
    );
    expect(
      db.selectArrays(`SELECT folder_path, folder_path_folded FROM source`),
    ).toEqual([['Archiv/ÜBERSICHT'.normalize('NFD'), 'archiv/übersicht']]);

    await indexArchive(
      [
        memoryMailboxFile('a.mbox', file, {
          folderPath: 'Büro',
          lastModified: 2,
        }),
      ],
      testDeps(db),
    );
    expect(db.selectValue(`SELECT folder_path_folded FROM source`)).toBe(
      'büro',
    );
  });

  it('keeps the location bytes exactly', async () => {
    const file = mbox(simple('one'), simple('two'));
    const { messages } = await readAll(file);

    await indexArchive([memoryMailboxFile('a.mbox', file)], testDeps(db));

    const locations = objects(
      `SELECT byte_offset, byte_len FROM message_location ORDER BY byte_offset`,
    );
    expect(locations).toHaveLength(2);
    locations.forEach((location, index) => {
      const start = location.byte_offset as number;
      const slice = file.subarray(start, start + (location.byte_len as number));
      expect(slice).toEqual(elementAt(messages, index).bytes);
    });
  });

  it('fills fts and fts_tri under message.id', async () => {
    const message = corpusMessage({
      from: 'Jürgen Müller <juergen@example.com>',
      to: ['anna@example.com'],
      subject: 'Stromrechnung März',
      body: 'Zaubertrank im Anhang',
      attachment: {
        filename: 'scan.pdf',
        mime: 'application/pdf',
        base64: 'JVBERi0xLjQK',
      },
    });
    await indexArchive(
      [memoryMailboxFile('a.mbox', mbox(message))],
      testDeps(db),
    );
    const id = db.selectValue(`SELECT id FROM message`);

    expect(matches('fts', '"muller"')).toEqual([id]);
    expect(matches('fts', '"scan"')).toEqual([id]);
    expect(matches('fts_tri', '"rechnung"')).toEqual([id]);
    expect(matches('fts_tri', '"anna"')).toEqual([id]);
    expect(matches('fts', '"zaubertrank"')).toEqual([id]);
    expect(matches('fts_tri', '"zaubertrank"')).toEqual([]);
  });

  it('keeps related attachments out of the attachment names', async () => {
    const inline = utf8(
      [
        'From: a@example.com',
        'To: b@example.com',
        'Subject: Inline',
        'MIME-Version: 1.0',
        'Content-Type: multipart/related; boundary="r"',
        '',
        '--r',
        'Content-Type: text/html; charset=utf-8',
        '',
        '<p>hi <img src="cid:logo"></p>',
        '--r',
        'Content-Type: image/png; name="logo.png"',
        'Content-Transfer-Encoding: base64',
        'Content-ID: <logo>',
        'Content-Disposition: inline; filename="logo.png"',
        '',
        'iVBORw0KGgo=',
        '--r--',
        '',
      ].join('\n'),
    );

    await indexArchive(
      [memoryMailboxFile('a.mbox', mbox(inline))],
      testDeps(db),
    );

    expect(objects(`SELECT filename FROM attachment`)).toEqual([
      { filename: 'logo.png' },
    ]);
    expect(db.selectValue(`SELECT has_attachment FROM message`)).toBe(0);
    expect(matches('fts', '"logo"')).toEqual([]);
  });

  it('includes bcc addresses', async () => {
    const message = utf8(
      [
        'From: a@example.com',
        'To: b@example.com',
        'Bcc: hidden@example.com',
        'Subject: Quiet',
        '',
        'body',
        '',
      ].join('\n'),
    );

    await indexArchive(
      [memoryMailboxFile('a.mbox', mbox(message))],
      testDeps(db),
    );

    expect(
      objects(`SELECT role, email FROM address WHERE role = 'bcc'`),
    ).toEqual([{ role: 'bcc', email: 'hidden@example.com' }]);
    expect(matches('fts_tri', '"hidden"')).toHaveLength(1);
  });

  it('dedups the same mail across mailboxes', async () => {
    const lf = mbox(corpusMessage({ ...base(), eol: 'lf' }));
    const crlf = mbox(corpusMessage({ ...base(), eol: 'crlf' }));

    const summary = await indexArchive(
      [memoryMailboxFile('a.mbox', lf), memoryMailboxFile('b.mbox', crlf)],
      testDeps(db),
    );

    expect(count('message')).toBe(1);
    expect(db.selectValue(`SELECT location_count FROM message`)).toBe(2);
    expect(summary.mailboxes[1]).toMatchObject({ messages: 1, duplicates: 1 });
    expect(summary).toMatchObject({ messagesRead: 2, messagesAdded: 1 });
  });

  it('dedups within one mailbox', async () => {
    const message = simple('twice');

    await indexArchive(
      [memoryMailboxFile('a.mbox', mbox(message, message))],
      testDeps(db),
    );

    expect(count('message')).toBe(1);
    expect(count('message_location')).toBe(2);
  });

  it('does not parse duplicates', async () => {
    const message = simple('twice');
    const other = memoryMailboxFile('b.mbox', mbox(message));
    let parses = 0;
    const deps = testDeps(db, {
      parse: (bytes) => {
        parses += 1;
        return parseMessage(bytes);
      },
    });

    await indexArchive(
      [memoryMailboxFile('a.mbox', mbox(message, message)), other],
      deps,
    );

    expect(parses).toBe(1);
  });

  it.each([
    {
      name: 'deleted everywhere',
      statuses: ['0009', '0009'],
      column: 'is_deleted',
      value: 1,
    },
    {
      name: 'deleted in one',
      statuses: ['0009', '0001'],
      column: 'is_deleted',
      value: 0,
    },
    {
      name: 'unread everywhere',
      statuses: ['0000', '0000'],
      column: 'is_unread',
      value: 1,
    },
    {
      name: 'read in one',
      statuses: ['0000', '0001'],
      column: 'is_unread',
      value: 0,
    },
    {
      name: 'unknown and unread',
      statuses: [undefined, '0000'],
      column: 'is_unread',
      value: 0,
    },
    {
      name: 'flagged in one',
      statuses: ['0005', '0001'],
      column: 'is_flagged',
      value: 1,
    },
  ])(
    'aggregates flags over locations: $name',
    async ({ statuses, column, value }) => {
      const file = mbox(
        ...statuses.map((status) => simple('same', { status })),
      );

      await indexArchive([memoryMailboxFile('a.mbox', file)], testDeps(db));

      expect(count('message')).toBe(1);
      expect(db.selectValue(`SELECT ${column} FROM message`)).toBe(value);
    },
  );

  it('hashes and parses unescaped bytes', async () => {
    const message = corpusMessage({
      ...base(),
      body: '>From here\n>>From there',
    });
    const file = mbox(message);
    const { messages } = await readAll(file);
    const parsed: Uint8Array[] = [];
    const deps = testDeps(db, {
      parse: (bytes) => {
        parsed.push(bytes);
        return parseMessage(bytes);
      },
    });

    await indexArchive([memoryMailboxFile('a.mbox', file)], deps);

    const unescaped = unescapeMboxrdFrom(elementAt(messages, 0).bytes);
    expect(db.selectValue(`SELECT content_hash FROM message`)).toBe(
      await contentHash(unescaped, sha256),
    );
    expect(parsed).toEqual([unescaped]);
    expect(unescaped).not.toEqual(elementAt(messages, 0).bytes);
  });

  it('falls back to receivedAt without a Date', async () => {
    const bytes = corpusMessage({ ...base(), date: undefined });
    const reader = fixedReader('tbb', [
      rawMessage(bytes, { receivedAt: 883613263 }),
    ]);

    await indexArchive(
      [memoryMailboxFile('Inbox', bytes, { format: 'tbb' })],
      testDeps(db, { formats: formatsWithReader(reader) }),
    );

    expect(db.selectValue(`SELECT date FROM message`)).toBe(883613263);
  });

  const implausiblyDatedMessage = () =>
    corpusMessage({ ...base(), date: 'Mon, 1 Jan 1900 00:00:00 +0000' });

  it('stores no date for an implausible Date', async () => {
    const file = mboxWith(SEPARATORS.tokenNoYear, implausiblyDatedMessage());

    await indexArchive([memoryMailboxFile('a.mbox', file)], testDeps(db));

    expect(db.selectValue(`SELECT date FROM message`)).toBeNull();
  });

  it('falls back to the separator date for an implausible Date', async () => {
    const message = implausiblyDatedMessage();

    await indexArchive(
      [memoryMailboxFile('a.mbox', mbox(message))],
      testDeps(db),
    );

    expect(db.selectValue(`SELECT date FROM message`)).toBe(1502709825);
  });

  it('falls back to the separator date without a Date header', async () => {
    const message = corpusMessage({ ...base(), date: undefined });

    await indexArchive(
      [memoryMailboxFile('a.mbox', mbox(message))],
      testDeps(db),
    );

    expect(db.selectValue(`SELECT date FROM message`)).toBe(1502709825);
  });

  it('writes in batches and reports progress', async () => {
    const file = mbox(...['a', 'b', 'c', 'd', 'e'].map((name) => simple(name)));
    const events: IndexProgress[] = [];
    const inDatabase: unknown[] = [];

    await indexArchive([memoryMailboxFile('a.mbox', file)], testDeps(db), {
      batchSize: 2,
      onProgress: (progress) => {
        events.push(progress);
        inDatabase.push(count('message'));
      },
    });

    expect([...new Set(events.map(({ total }) => total.messages))]).toEqual([
      0, 2, 4, 5,
    ]);
    expect(inDatabase).toEqual(events.map(({ total }) => total.messages));
  });

  it('hands each progress event over as a snapshot', async () => {
    const file = mbox(...['a', 'b', 'c'].map((name) => simple(name)));
    const events: IndexProgress[] = [];
    const messagesWhenReceived: (number | undefined)[] = [];

    await indexArchive([memoryMailboxFile('a.mbox', file)], testDeps(db), {
      batchSize: 1,
      onProgress: (progress) => {
        events.push(progress);
        messagesWhenReceived.push(progress.mailbox?.messages);
      },
    });

    expect(events.map(({ mailbox }) => mailbox?.messages)).toEqual(
      messagesWhenReceived,
    );
  });

  it('reports bytes per source and in total', async () => {
    const first = memoryMailboxFile('a.mbox', mbox(simple('a'), simple('b')));
    const second = memoryMailboxFile('b.mbox', mbox(simple('c')));
    const events: IndexProgress[] = [];

    await indexArchive([second, first], testDeps(db), {
      batchSize: 1,
      onProgress: (progress) => events.push(progress),
    });

    const total = first.size + second.size;
    const last = events.at(-1);
    expect(last?.total).toMatchObject({
      bytesRead: total,
      bytesTotal: total,
      mailboxesDone: 2,
      mailboxesTotal: 2,
    });
    expect(last?.mailbox).toMatchObject({
      path: 'b.mbox',
      bytesRead: second.size,
    });
    const afterFirst = events.find(({ total: t }) => t.mailboxesDone === 1);
    expect(afterFirst?.mailbox).toMatchObject({
      path: 'a.mbox',
      bytesRead: first.size,
    });
    const bytes = events.map(({ total: t }) => t.bytesRead);
    expect(bytes).toEqual([...bytes].sort((a, b) => a - b));
  });

  it('names the folder of each mailbox it reads', async () => {
    const events: IndexProgress[] = [];

    await indexArchive(
      [
        memoryMailboxFile('a.mbox', mbox(simple('a')), {
          folderPath: 'Mail/A',
        }),
        memoryMailboxFile('b.mbox', mbox(simple('b')), {
          folderPath: 'Mail/B',
        }),
      ],
      testDeps(db),
      { batchSize: 1, onProgress: (progress) => events.push(progress) },
    );

    const named = events.flatMap(({ mailbox }) =>
      mailbox === null ? [] : [[mailbox.path, mailbox.folderPath]],
    );
    expect(new Set(named.map(([path]) => path))).toEqual(
      new Set(['a.mbox', 'b.mbox']),
    );
    for (const [path, folderPath] of named) {
      expect(folderPath).toBe(path === 'a.mbox' ? 'Mail/A' : 'Mail/B');
    }
  });

  it('stores zero-length messages as one message with several locations', async () => {
    const empty = {
      separator: SEPARATORS.dash,
      message: new Uint8Array(0),
      endsWithBlankLine: false,
    };
    const file = rawMboxFile([
      { separator: SEPARATORS.dash, message: simple('real') },
      empty,
      empty,
      { separator: SEPARATORS.dash, message: simple('other') },
    ]);

    const summary = await indexArchive(
      [memoryMailboxFile('a.mbox', file)],
      testDeps(db),
    );

    expect(summary.mailboxes[0]).toMatchObject({ messages: 4, duplicates: 1 });
    expect(count('message')).toBe(3);
    expect(count('message_location')).toBe(4);
  });

  it('keeps the location of a message that fails to parse', async () => {
    const deps = testDeps(db, {
      parse: (bytes) =>
        new TextDecoder().decode(bytes).includes('broken')
          ? Promise.reject(new MessageParseError('Could not parse the message'))
          : parseMessage(bytes),
    });
    const file = mbox(simple('fine'), simple('broken'));

    const summary = await indexArchive(
      [memoryMailboxFile('a.mbox', file)],
      deps,
    );

    expect(summary.mailboxes[0]).toMatchObject({
      outcome: 'indexed',
      messages: 2,
      parseErrors: 1,
    });
    expect(count('message')).toBe(2);
    expect(count('message_location')).toBe(2);
    expect(
      objects(`SELECT subject, from_email FROM message WHERE subject = ''`),
    ).toHaveLength(1);
    expect(objects(`SELECT kind, detail FROM index_issue`)).toEqual([
      {
        kind: 'parse-error',
        detail: 'MessageParseError: Could not parse the message',
      },
    ]);
    expect(count('fts')).toBe(1);
  });

  it('records reader anomalies', async () => {
    const file = utf8(`${new TextDecoder().decode(simple('x'))}\n`);

    const summary = await indexArchive(
      [memoryMailboxFile('a.mbox', file)],
      testDeps(db),
    );

    expect(elementAt(summary.mailboxes, 0).anomalies).toBe(1);
    expect(objects(`SELECT kind, byte_offset FROM index_issue`)).toEqual([
      { kind: 'anomaly:missing-leading-separator', byte_offset: 0 },
    ]);
  });

  it('takes a descriptor for every format', () => {
    // @ts-expect-error -- a formats table without tbb does not compile
    const formats: IndexerDeps['formats'] = { mbox: MAILBOX_FORMATS.mbox };
    expect(formats.mbox).toBe(MAILBOX_FORMATS.mbox);
  });

  it.each([1, 2])(
    'keeps the messages read before a failure (batch size %i)',
    async (batchSize) => {
      const failing: MailboxReader = {
        format: 'mbox',
        async *read() {
          yield rawMessage(simple('one'));
          yield rawMessage(simple('two'), { offset: 1000 });
          await Promise.resolve();
          throw new DOMException('changed on disk', 'NotReadableError');
        },
      };

      const summary = await indexArchive(
        [memoryMailboxFile('a.mbox', utf8('x'))],
        testDeps(db, { formats: formatsWithReader(failing) }),
        { batchSize },
      );

      expect(summary.mailboxes[0]).toMatchObject({
        outcome: 'failed',
        messages: 2,
        readError: 'NotReadableError: changed on disk',
      });
      expect(count('message')).toBe(2);
      expect(objects(`SELECT kind FROM index_issue`)).toEqual([
        { kind: 'read-error' },
      ]);
      expect(db.selectValue(`SELECT indexed_complete FROM source`)).toBe(0);
    },
  );

  it('stops when the signal aborts and keeps committed batches', async () => {
    const controller = new AbortController();
    const file = mbox(...['a', 'b', 'c', 'd'].map((name) => simple(name)));

    const summary = await indexArchive(
      [memoryMailboxFile('a.mbox', file)],
      testDeps(db),
      {
        batchSize: 2,
        signal: controller.signal,
        onProgress: ({ total }) => {
          if (total.messages === 2) controller.abort();
        },
      },
    );

    expect(summary.status).toBe('cancelled');
    expect(elementAt(summary.mailboxes, 0).outcome).toBe('cancelled');
    expect(count('message')).toBe(2);
  });

  it('commits the pending batch when the signal aborts mid-batch', async () => {
    const controller = new AbortController();
    const aborting: MailboxReader = {
      format: 'mbox',
      // eslint-disable-next-line @typescript-eslint/require-await -- AsyncIterable contract
      async *read() {
        yield rawMessage(simple('one'));
        yield rawMessage(simple('two'), { offset: 1000 });
        controller.abort();
        yield rawMessage(simple('three'), { offset: 2000 });
      },
    };
    const events: IndexProgress[] = [];

    const summary = await indexArchive(
      [memoryMailboxFile('a.mbox', utf8('x'))],
      testDeps(db, { formats: formatsWithReader(aborting) }),
      { signal: controller.signal, onProgress: (e) => events.push(e) },
    );

    expect(summary.status).toBe('cancelled');
    expect(summary.mailboxes[0]).toMatchObject({
      outcome: 'cancelled',
      messages: 2,
    });
    expect(count('message')).toBe(2);
    expect(count('message_location')).toBe(2);
    expect(db.selectValue(`SELECT indexed_complete FROM source`)).toBe(0);
    expect(events.at(-1)?.total).toMatchObject({
      messages: 2,
      mailboxesDone: 0,
    });
  });

  it('counts parse errors, anomalies and failed sources as errors', async () => {
    const file = new Uint8Array([...utf8('junk\n'), ...mbox(simple('broken'))]);
    const events: IndexProgress[] = [];
    const deps = testDeps(db, {
      parse: () => Promise.reject(new MessageParseError('no')),
    });

    await indexArchive(
      [
        memoryMailboxFile('a.mbox', file),
        memoryMailboxFile('b', utf8('x'), { format: 'tbb' }),
      ],
      deps,
      { onProgress: (e) => events.push(e) },
    );

    expect(events.at(-1)?.total.errors).toBe(3);
  });
});

function base() {
  return {
    from: 'sender@example.com',
    to: ['rcpt@example.com'],
    subject: 'Same mail',
    body: 'Hello there',
    date: MARCH_15_2019,
    messageId: '<same@example.com>',
  };
}

function rawMessage(
  bytes: Uint8Array,
  extra: Partial<RawMessage> = {},
): RawMessage {
  return {
    offset: 0,
    length: bytes.length,
    bytes,
    flags: {
      known: false,
      deleted: false,
      read: false,
      answered: false,
      flagged: false,
      forwarded: false,
    },
    ...extra,
  };
}

function fixedReader(
  format: MailboxReader['format'],
  messages: RawMessage[],
): MailboxReader {
  return {
    format,
    // eslint-disable-next-line @typescript-eslint/require-await -- AsyncIterable contract
    async *read() {
      yield* messages;
    },
  };
}
